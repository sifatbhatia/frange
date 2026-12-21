package app.frange.bridge

import app.frange.kit.*
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.isActive
import kotlinx.coroutines.job
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

sealed class BridgeFailure(message: String) : Exception(message) {
    class Unauthorized : BridgeFailure("Your pairing has expired. Enter the bridge token again.")
    class InvalidResponse : BridgeFailure("The bridge returned an invalid response.")
    class BadStatus(val status: Int, message: String?) :
        BridgeFailure(message ?: "The bridge returned HTTP $status.")
    class Missing(field: String) : BridgeFailure("The bridge did not return $field.")
    class LargeFile : BridgeFailure("Interfrange can send files up to 25 MB.")
    class EmptyFile : BridgeFailure("This file is empty.")
    class Failed(message: String) : BridgeFailure(message)

    companion object {
        private const val UNREACHABLE =
            "Couldn’t reach the bridge. Check that it’s running and that this device is on the same network or connected to Tailscale."

        fun friendly(error: Throwable, host: String? = null): String {
            if (error is BridgeFailure) return error.message ?: "Something went wrong."
            val at = host?.takeIf { it.isNotBlank() } ?: "the bridge"
            val refused =
                "$at answered, but the bridge isn’t running there. Start Interfrange on the PC or run pnpm start."
            fun isRefused(text: String) = "refused" in text || "econnrefused" in text
            return when (error) {
                is UnknownHostException ->
                    "Couldn’t find $at. If it’s a Tailscale name, check Tailscale is on, or use the PC’s 100.x address."
                is SocketTimeoutException -> UNREACHABLE
                is ConnectException ->
                    if (isRefused(error.message.orEmpty().lowercase())) refused else UNREACHABLE
                is IOException -> {
                    val text = error.message.orEmpty().lowercase()
                    when {
                        isRefused(text) -> refused
                        "connect" in text || "unreachable" in text || "timed out" in text || "reset" in text -> UNREACHABLE
                        else -> error.message ?: "A network error occurred."
                    }
                }
                else -> error.message ?: "Something went wrong."
            }
        }
    }
}

@Serializable data class RenameSnapshot(val sessionId: String, val revision: Int, val generation: Int? = null, val title: String? = null)
@Serializable data class RenameResult(val title: String)

class BridgeClient(
    private val baseURL: String,
    private val token: String,
    val unauthorized: () -> Unit = {},
) {
    internal val terminalPage: String get() = baseURL.trimEnd('/') + "/terminal"

    internal fun connectTerminal(view: android.webkit.WebView, threadId: String) {
        val id = org.json.JSONObject.quote(threadId)
        val key = org.json.JSONObject.quote(token)
        val page = org.json.JSONObject.quote(terminalPage)
        view.evaluateJavascript("if(location.href === $page) window.interfrangeConnect($id,$key)", null)
    }

    /** Fetch a live browser JPEG/snapshot frame with optional ETag revalidation (returns null bytes on 304/204). */
    suspend fun browserLiveFrame(path: String, ifNoneMatch: String? = null): Pair<ByteArray?, String?> =
        withContext(Dispatchers.IO) {
            val full = baseURL.trimEnd('/') + if (path.startsWith("/")) path else "/$path"
            val builder = Request.Builder()
                .url(full)
                .header("Authorization", "Bearer $token")
                .header("Accept", "image/webp,image/jpeg,image/png,*/*")
            if (!ifNoneMatch.isNullOrBlank()) builder.header("If-None-Match", ifNoneMatch)
            client(20).newCall(builder.build()).execute().use { resp ->
                if (resp.code == 304) return@withContext null to (resp.header("ETag") ?: ifNoneMatch)
                if (!resp.isSuccessful || resp.code == 204) return@withContext null to ifNoneMatch
                resp.body?.bytes() to (resp.header("ETag") ?: ifNoneMatch)
            }
        }

    suspend fun browserLiveStatus(path: String): JsonObject? = withContext(Dispatchers.IO) {
        val full = baseURL.trimEnd('/') + if (path.startsWith("/")) path else "/$path"
        val req = Request.Builder().url(full).header("Authorization", "Bearer $token").build()
        client(15).newCall(req).execute().use { resp ->
            if (!resp.isSuccessful) return@withContext null
            val text = resp.body?.string() ?: return@withContext null
            runCatching { BridgeJson.parseToJsonElement(text) as? JsonObject }.getOrNull()
        }
    }

    suspend fun browserLiveInput(path: String, payload: JsonObject): Boolean = withContext(Dispatchers.IO) {
        val full = baseURL.trimEnd('/') + if (path.startsWith("/")) path else "/$path"
        val body = payload.toString().toRequestBody("application/json; charset=utf-8".toMediaType())
        val req = Request.Builder().url(full).header("Authorization", "Bearer $token").post(body).build()
        client(25).newCall(req).execute().use { it.isSuccessful }
    }
    /** host[:port] as the user typed it, for error messages. */
    val host: String = baseURL.substringAfter("://").substringBefore("/")

    /** Fed by the connection monitor: every request answers "is the PC reachable". */
    var reachability: ((Boolean) -> Unit)? = null

    private val base = OkHttpClient()

    private fun client(timeoutSeconds: Long): OkHttpClient =
        base.newBuilder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(timeoutSeconds, TimeUnit.SECONDS)
            .writeTimeout(timeoutSeconds, TimeUnit.SECONDS)
            .build()

    private fun request(
        path: String,
        method: String,
        query: List<Pair<String, String>> = emptyList(),
        body: JsonElement? = null,
    ): Request {
        val url = buildString {
            append(baseURL)
            append(path)
            if (query.isNotEmpty()) {
                append('?')
                append(query.joinToString("&") { (k, v) -> "${encode(k)}=${encode(v)}" })
            }
        }
        val builder = Request.Builder().url(url)
        if (path != "/health") builder.header("Authorization", "Bearer $token")
        when (method) {
            "GET" -> builder.get()
            "DELETE" -> builder.delete(
                body?.let { BridgeJson.encodeToString(JsonElement.serializer(), it).toRequestBody(JSON) }
                    ?: ByteArray(0).toRequestBody(null)
            )
            else -> builder.method(
                method,
                (body?.let { BridgeJson.encodeToString(JsonElement.serializer(), it) } ?: "{}")
                    .toRequestBody(JSON)
            )
        }
        return builder.build()
    }

    private fun encode(value: String): String =
        java.net.URLEncoder.encode(value, "UTF-8").replace("+", "%20")

    private fun validate(code: Int, data: ByteArray) {
        if (code == 401) {
            unauthorized()
            throw BridgeFailure.Unauthorized()
        }
        if (code !in 200..299) {
            val message = runCatching {
                BridgeJson.decodeFromString<BridgeErrorResponse>(String(data, Charsets.UTF_8)).error
            }.getOrNull()
            throw BridgeFailure.BadStatus(code, message)
        }
    }

    private suspend fun execute(request: Request, timeoutSeconds: Long): ByteArray =
        withContext(Dispatchers.IO) {
            val call = client(timeoutSeconds).newCall(request)
            kotlinx.coroutines.currentCoroutineContext().job.invokeOnCompletion { call.cancel() }
            try {
                call.execute().use { response ->
                    val data = response.body.bytes()
                    validate(response.code, data)
                    reachability?.invoke(true)
                    data
                }
            } catch (e: java.io.IOException) {
                if (isActive && "canceled" !in e.message.orEmpty().lowercase()) reachability?.invoke(false)
                throw e
            }
        }

    private suspend fun get(path: String, query: List<Pair<String, String>> = emptyList(), timeout: Long = 65): ByteArray =
        execute(request(path, "GET", query), timeout)

    private suspend fun post(path: String, body: JsonElement, timeout: Long = 65): ByteArray =
        execute(request(path, "POST", body = body), timeout)

    private suspend fun delete(path: String, body: JsonElement): ByteArray =
        execute(request(path, "DELETE", body = body), 65)

    private inline fun <reified T> decode(data: ByteArray): T =
        BridgeJson.decodeFromString(String(data, Charsets.UTF_8))

    suspend fun health(): HealthResponse = decode(get("/health", timeout = 12))

    /** Open human-in-the-loop questions the bridge parked (legacy frame path), for the watch poll. */
    suspend fun pendingRequests(): PendingRequestsResponse = decode(get("/api/requests", timeout = 20))

    suspend fun sessions(query: String, cursor: String? = null): SessionsResponse {
        val items = mutableListOf("limit" to "50")
        if (query.isNotEmpty()) items.add("query" to query)
        if (cursor != null) items.add("cursor" to cursor)
        return decode(get("/api/sessions", items))
    }

    /** History with tool outputs left out (fetched on demand); statusOnly answers running state and info only. */
    suspend fun open(sessionId: String, statusOnly: Boolean = false): OpenThreadResponse =
        decode(post("/api/threads/open", jsonObject("sessionId" to jsonString(sessionId), "lazyTools" to jsonBool(true), "statusOnly" to jsonBool(statusOnly))))

    /** One tool output a history marked contentPending; null when the bridge no longer has it. */
    suspend fun toolResult(sessionId: String, toolCallId: String): String? =
        runCatching { decode<ToolResultResponse>(get("/api/threads/tool-result", listOf("sessionId" to sessionId, "toolCallId" to toolCallId))).content }.getOrNull()

    suspend fun bots(): BotsResponse = decode(get("/api/bots"))

    suspend fun openBot(profile: String, statusOnly: Boolean = false): OpenThreadResponse =
        decode(post("/api/bots/open", jsonObject("profile" to jsonString(profile), "lazyTools" to jsonBool(true), "statusOnly" to jsonBool(statusOnly))))

    suspend fun agents(): AgentsResponse = decode(get("/api/agents"))

    suspend fun agentThreads(): AgentThreadsResponse = decode(get("/api/agents/threads"))

    suspend fun startAgent(id: String, project: String?): AgentThread {
        val body = mutableMapOf("agentId" to jsonString(id))
        if (project != null) body["project"] = jsonString(project)
        return decode(post("/api/agents/threads", jsonObjectOf(body)))
    }

    suspend fun steer(threadId: String, text: String): SteerResponse =
        decode(post("/api/threads/steer", jsonObject("threadId" to jsonString(threadId), "text" to jsonString(text))))

    suspend fun interrupt(threadId: String) {
        post("/api/threads/interrupt", jsonObject("threadId" to jsonString(threadId)), timeout = 10)
    }

    suspend fun respond(threadId: String, prompt: Prompt, value: String) {
        val body = mutableMapOf(
            "threadId" to jsonString(threadId),
            "kind" to jsonString(prompt.kind.raw),
            "promptId" to jsonString(prompt.promptId),
            "value" to jsonString(value),
        )
        prompt.generation?.let { body["generation"] = jsonNumber(it) }
        decode<PromptResponse>(post("/api/prompts/respond", jsonObjectOf(body)))
    }

    suspend fun models(threadId: String, refresh: Boolean): ModelOptionsResponse {
        val query = mutableListOf("threadId" to threadId)
        if (refresh) query.add("refresh" to "1")
        return decode(get("/api/threads/model", query, timeout = if (refresh) 190 else 65))
    }

    /** Provider inventory. `profile` scopes it to one bot, so a bot editor reads that bot's routes. */
    suspend fun providers(refresh: Boolean = false, profile: String? = null): ProvidersResponse {
        val query = mutableListOf<Pair<String, String>>()
        if (refresh) query.add("refresh" to "1")
        if (!profile.isNullOrBlank()) query.add("profile" to profile)
        return decode(get("/api/providers", query, timeout = if (refresh) 190 else 65))
    }

    suspend fun customProviders(): CustomProvidersResponse = decode(get("/api/providers/custom"))

    suspend fun saveCustomProvider(
        name: String,
        baseUrl: String,
        keyEnv: String? = null,
        originalName: String? = null,
        remove: Boolean = false,
        apiKey: String? = null,
    ): CustomProvidersResponse {
        val body = mutableMapOf<String, JsonElement>()
        if (name.isNotBlank()) body["name"] = jsonString(name)
        if (remove) body["remove"] = jsonBool(true)
        else {
            body["base_url"] = jsonString(baseUrl)
            keyEnv?.takeIf { it.isNotBlank() }?.let { body["key_env"] = jsonString(it) }
            apiKey?.takeIf { it.isNotBlank() }?.let { body["api_key"] = jsonString(it) }
            originalName?.takeIf { it.isNotBlank() }?.let { body["originalName"] = jsonString(it) }
        }
        return decode(post("/api/providers/custom", jsonObjectOf(body)))
    }

    suspend fun fallbackProviders(): FallbackProvidersResponse = decode(get("/api/providers/fallback"))

    suspend fun saveFallbackProviders(providers: List<FallbackProvider>): FallbackProvidersResponse {
        val list = providers.map { provider ->
            val map = mutableMapOf<String, JsonElement>(
                "provider" to jsonString(provider.provider),
                "model" to jsonString(provider.model),
            )
            provider.keyEnv?.takeIf { it.isNotBlank() }?.let { map["key_env"] = jsonString(it) }
            jsonObjectOf(map)
        }
        return decode(post("/api/providers/fallback", jsonObject("providers" to jsonArrayOf(list))))
    }

    suspend fun saveProviderKey(slug: String, apiKey: String): ProviderResponse =
        decode(post("/api/providers/save-key", jsonObject("slug" to jsonString(slug), "apiKey" to jsonString(apiKey))))

    suspend fun disconnectProvider(slug: String): OKResponse =
        decode(post("/api/providers/disconnect", jsonObject("slug" to jsonString(slug))))

    suspend fun setDefaultModel(model: String, provider: String): ModelChangeResponse =
        decode(post("/api/providers/default", jsonObject("model" to jsonString(model), "provider" to jsonString(provider))))

    suspend fun botConfig(profile: String): JsonObject =
        decode(get("/api/bots/config", listOf("profile" to profile)))

    suspend fun saveBotConfig(body: JsonObject): JsonObject =
        decode(post("/api/bots/config", body))

    suspend fun createBot(body: JsonObject): JsonObject =
        decode(post("/api/bots/create", body))

    suspend fun mcpServers(profile: String? = null): JsonObject =
        decode(get("/api/mcp/servers", if (!profile.isNullOrBlank()) listOf("profile" to profile) else emptyList()))

    suspend fun toggleMcpServer(name: String, enabled: Boolean, profile: String? = null): JsonObject {
        val fields = mutableMapOf<String, JsonElement>("name" to jsonString(name), "enabled" to jsonBool(enabled))
        profile?.takeIf { it.isNotBlank() }?.let { fields["profile"] = jsonString(it) }
        return decode(post("/api/mcp/toggle", jsonObjectOf(fields)))
    }

    suspend fun testMcpServer(name: String, profile: String? = null): JsonObject {
        val fields = mutableMapOf<String, JsonElement>("name" to jsonString(name))
        profile?.takeIf { it.isNotBlank() }?.let { fields["profile"] = jsonString(it) }
        return decode(post("/api/mcp/test", jsonObjectOf(fields), timeout = 55))
    }

    suspend fun systemMachines(): JsonObject =
        decode(get("/api/system/machines"))

    suspend fun refreshRuntime(threadId: String, mode: String, confirm: Boolean): RefreshRuntimeResponse =
        decode(post("/api/threads/${encode(threadId)}/refresh-runtime", jsonObject("mode" to jsonString(mode), "confirm" to jsonBool(confirm)), timeout = 150))

    suspend fun fusionStatus(): FusionStatus = decode(get("/api/fusion/status"))

    /** Pick a model and, optionally, the reasoning level in the same fenced mutation. */
    suspend fun setModel(threadId: String, model: String, provider: String?, reasoning: String? = null): ModelChangeResponse {
        val body = mutableMapOf("threadId" to jsonString(threadId), "model" to jsonString(model))
        if (provider != null) body["provider"] = jsonString(provider)
        if (reasoning != null) body["reasoning"] = jsonString(reasoning)
        return decode(post("/api/threads/model", jsonObjectOf(body)))
    }

    /** Reasoning alone, leaving the model where it is. `null` hands the level back to the profile. */
    suspend fun setReasoning(threadId: String, effort: String?): ModelChangeResponse {
        val body = mutableMapOf("threadId" to jsonString(threadId))
        if (effort != null) body["effort"] = jsonString(effort)
        return decode(post("/api/threads/reasoning", jsonObjectOf(body)))
    }

    suspend fun enableFusion(threadId: String, leadModel: String, leadProvider: String, sidekickModel: String, sidekickProvider: String) {
        post("/api/threads/fusion", jsonObject(
            "threadId" to jsonString(threadId), "enabled" to jsonBool(true),
            "lead" to jsonObject("model" to jsonString(leadModel), "provider" to jsonString(leadProvider)),
            "sidekick" to jsonObject("model" to jsonString(sidekickModel), "provider" to jsonString(sidekickProvider)),
        ))
    }

    suspend fun upload(name: String, mimeType: String, data: ByteArray): String {
        val result = decode<UploadResponse>(
            post(
                "/api/uploads",
                jsonObject(
                    "name" to jsonString(name),
                    "mimeType" to jsonString(mimeType),
                    "base64" to jsonString(android.util.Base64.encodeToString(data, android.util.Base64.NO_WRAP)),
                ),
                timeout = 300,
            )
        )
        val id = result.id
        if (id.isNullOrEmpty()) throw BridgeFailure.Missing("an upload ID")
        return id
    }

    suspend fun rpcResult(
        method: String,
        params: Map<String, JsonElement>,
        threadId: String? = null,
        timeoutMs: Int? = null,
    ): JsonElement? {
        val body = mutableMapOf(
            "method" to jsonString(method),
            "params" to jsonObjectOf(params),
        )
        if (threadId != null) body["threadId"] = jsonString(threadId)
        if (timeoutMs != null) body["timeoutMs"] = jsonNumber(timeoutMs)
        val data = post("/api/rpc", jsonObjectOf(body), timeout = timeoutMs?.let { it / 1000L + 10 } ?: 65)
        val response = decode<RPCResponse<JsonElement>>(data)
        return response.result
    }

    suspend inline fun <reified T> rpc(
        method: String,
        params: Map<String, JsonElement>,
        threadId: String? = null,
        timeoutMs: Int? = null,
    ): T? = rpcResult(method, params, threadId, timeoutMs)?.let { BridgeJson.decodeFromJsonElement<T>(it) }

    suspend fun threads(): ThreadsResponse = decode(get("/api/threads"))

    suspend fun deleteThread(id: String) {
        delete("/api/threads", jsonObject("threadId" to jsonString(id)))
    }

    suspend fun deleteSession(sessionId: String) {
        post("/api/sessions/delete", jsonObject("sessionId" to jsonString(sessionId)))
    }

    suspend fun renameSnapshot(sessionId: String): RenameSnapshot =
        decode(get("/api/threads/rename", listOf("sessionId" to sessionId)))

    suspend fun renameSession(snapshot: RenameSnapshot, title: String): String {
        val fields = mutableMapOf("sessionId" to jsonString(snapshot.sessionId), "title" to jsonString(title), "revision" to jsonNumber(snapshot.revision))
        snapshot.generation?.let { fields["generation"] = jsonNumber(it) }
        val result: RenameResult = decode(post("/api/threads/rename", jsonObjectOf(fields)))
        return result.title
    }

    suspend fun automationList(includeArchived: Boolean = false): AutomationSnapshot {
        val query = if (includeArchived) listOf("includeArchived" to "1") else emptyList()
        val el = BridgeJson.parseToJsonElement(String(get("/api/automation", query), Charsets.UTF_8))
        return AutomationParser.parseSnapshot(el)
    }

    suspend fun automationKanbanTaskDetail(boardSlug: String, taskId: String): KanbanTaskDetail? {
        val el = BridgeJson.parseToJsonElement(
            String(get("/api/automation/kanban/tasks/${encode(boardSlug)}/${encode(taskId)}"), Charsets.UTF_8),
        )
        return AutomationParser.parseKanbanTaskDetail(el)
    }

    suspend fun automationCron(params: Map<String, JsonElement>) {
        post("/api/automation/cron", jsonObjectOf(params))
    }

    suspend fun run(threadId: String, content: JsonElement, onEvent: suspend (RunEvent) -> Unit) =
        withContext(Dispatchers.IO) {
            val input = jsonObject(
                "threadId" to jsonString(threadId),
                "runId" to jsonString(UUID.randomUUID().toString()),
                "state" to jsonObjectOf(emptyMap()),
                "tools" to jsonArrayOf(emptyList()),
                "context" to jsonArrayOf(emptyList()),
                "forwardedProps" to jsonObjectOf(emptyMap()),
                "messages" to jsonArrayOf(
                    listOf(
                        jsonObject(
                            "id" to jsonString("user-" + UUID.randomUUID().toString()),
                            "role" to jsonString("user"),
                            "content" to content,
                        )
                    )
                ),
            )
            val request = request("/copilotkit/agent/hermes/run", "POST", body = input)
                .newBuilder()
                .header("Accept", "text/event-stream")
                .build()
            val call = client(300).newCall(request)
            currentCoroutineContext().job.invokeOnCompletion { call.cancel() }
            try {
                call.execute().use { response ->
                    if (response.code != 401 && response.code !in 200..299) {
                        val data = response.body.byteStream().use { stream ->
                            val out = java.io.ByteArrayOutputStream()
                            val buffer = ByteArray(8192)
                            while (out.size() < 64 * 1024) {
                                val read = stream.read(buffer)
                                if (read < 0) break
                                out.write(buffer, 0, read)
                            }
                            out.toByteArray()
                        }
                        validate(response.code, data)
                    }
                    validate(response.code, ByteArray(0))
                    val parser = SSEParser()
                    val stream = response.body.byteStream()
                    val buffer = ByteArray(8192)
                    while (true) {
                        val read = try {
                            stream.read(buffer)
                        } catch (e: IOException) {
                            if (!isActive) break else throw e
                        }
                        if (read < 0) break
                        for (i in 0 until read) {
                            val data = parser.feed(buffer[i]) ?: continue
                            val event = RunEvent.decode(data) ?: continue
                            if (!isActive) return@withContext
                            onEvent(event)
                        }
                    }
                }
            } catch (e: IOException) {
                if (!isActive) return@withContext
                if ("canceled" !in e.message.orEmpty().lowercase()) reachability?.invoke(false)
                throw e
            }
        }

    /** Subscribe to multiplexed push change events (`/api/frange/events`) to replace 15s polling. */
    suspend fun streamFrangeEvents(onKind: suspend (String) -> Unit) = withContext(Dispatchers.IO) {
        val req = request("/api/frange/events", "GET")
            .newBuilder()
            .header("Accept", "text/event-stream")
            .build()
        val call = client(300).newCall(req)
        currentCoroutineContext().job.invokeOnCompletion { call.cancel() }
        call.execute().use { response ->
            if (response.code !in 200..299) return@withContext
            val parser = SSEParser()
            val stream = response.body.byteStream()
            val buffer = ByteArray(4096)
            while (isActive) {
                val read = stream.read(buffer)
                if (read < 0) break
                for (i in 0 until read) {
                    val data = parser.feed(buffer[i]) ?: continue
                    val kind = runCatching {
                        val obj = kotlinx.serialization.json.Json.parseToJsonElement(data.decodeToString()) as? JsonObject
                        (obj?.get("kind") as? kotlinx.serialization.json.JsonPrimitive)?.content
                    }.getOrNull()
                    if (!kind.isNullOrBlank()) onKind(kind)
                }
            }
        }
    }

    companion object {
        private val JSON = "application/json".toMediaType()
    }
}
