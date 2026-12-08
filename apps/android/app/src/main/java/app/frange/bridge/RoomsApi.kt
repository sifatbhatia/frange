package app.frange.bridge

import app.frange.kit.BridgeJson
import app.frange.kit.MediaFetcher
import app.frange.kit.RoomChangeEvent
import app.frange.kit.RoomContextResponse
import app.frange.kit.RoomControlResponse
import app.frange.kit.RoomCreateResponse
import app.frange.kit.RoomDisbandResponse
import app.frange.kit.RoomErrorResponse
import app.frange.kit.RoomListResponse
import app.frange.kit.RoomMemberSpec
import app.frange.kit.RoomMembersResponse
import app.frange.kit.RoomOpenResponse
import app.frange.kit.RoomRenameResponse
import app.frange.kit.RoomSendResponse
import app.frange.kit.SSEParser
import app.frange.kit.jsonBool
import app.frange.kit.jsonNumber
import app.frange.kit.jsonObjectOf
import app.frange.kit.jsonString
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.isActive
import kotlinx.coroutines.job
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody

/**
 * Self-contained client for the bridge's allow-listed /api/rooms* surface.
 *
 * It deliberately duplicates BridgeClient's tiny base-url/token request plumbing instead of
 * extending or editing it: the room endpoints are a separate control surface and the main
 * client is shared with other in-flight work.
 */
class RoomsApi(
    private val baseURL: String,
    private val token: String,
    val unauthorized: () -> Unit = {},
) {
    val host: String = baseURL.substringAfter("://").substringBefore("/")

    /** Pre-commit send refusal. Only this error is safe to put back into the composer. */
    class NotAdmitted(
        message: String,
        val text: String?,
        val eventId: String?,
        val reason: String?,
    ) : Exception(message)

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
            append(baseURL.trimEnd('/'))
            append(path)
            if (query.isNotEmpty()) {
                append('?')
                append(query.joinToString("&") { (key, value) -> "${encode(key)}=${encode(value)}" })
            }
        }
        val builder = Request.Builder().url(url).header("Authorization", "Bearer $token")
        when (method) {
            "GET" -> builder.get()
            else -> builder.method(
                method,
                (body?.let { BridgeJson.encodeToString(JsonElement.serializer(), it) } ?: "{}")
                    .toRequestBody(JSON),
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
            val roomError = runCatching {
                BridgeJson.decodeFromString<RoomErrorResponse>(String(data, Charsets.UTF_8))
            }.getOrNull()
            if (roomError?.admitted == false) {
                throw NotAdmitted(
                    roomError.error ?: "The message was not admitted to the room.",
                    roomError.text,
                    roomError.eventId,
                    roomError.reason,
                )
            }
            throw BridgeFailure.BadStatus(code, roomError?.error)
        }
    }

    private suspend fun execute(request: Request, timeoutSeconds: Long): ByteArray =
        withContext(Dispatchers.IO) {
            val call = client(timeoutSeconds).newCall(request)
            currentCoroutineContext().job.invokeOnCompletion { call.cancel() }
            call.execute().use { response ->
                val data = response.body.bytes()
                validate(response.code, data)
                data
            }
        }

    private suspend fun get(path: String, query: List<Pair<String, String>> = emptyList(), timeout: Long = 65): ByteArray =
        execute(request(path, "GET", query), timeout)

    private suspend fun post(path: String, body: JsonElement, timeout: Long = 65): ByteArray =
        execute(request(path, "POST", body = body), timeout)

    private inline fun <reified T> decode(data: ByteArray): T =
        BridgeJson.decodeFromString(String(data, Charsets.UTF_8))

    suspend fun list(limit: Int = 40, offset: Int = 0, includeDisbanded: Boolean = false): RoomListResponse {
        val query = mutableListOf("limit" to limit.toString(), "offset" to offset.toString())
        if (includeDisbanded) query.add("includeDisbanded" to "1")
        return decode(get("/api/rooms", query))
    }

    suspend fun create(name: String, members: List<RoomMemberSpec>): RoomCreateResponse {
        val memberValues = members.map { member ->
            if (member.displayName.isNullOrBlank()) {
                jsonString(member.profile)
            } else {
                jsonObjectOf(
                    mapOf(
                        "profile" to jsonString(member.profile),
                        "displayName" to jsonString(member.displayName),
                    ),
                )
            }
        }
        return decode(
            post(
                "/api/rooms",
                jsonObjectOf(
                    mapOf(
                        "name" to jsonString(name),
                        "members" to kotlinx.serialization.json.JsonArray(memberValues),
                    ),
                ),
                timeout = 90,
            ),
        )
    }

    suspend fun updateContext(
        roomId: String,
        purpose: String,
        notes: String,
        routing: String,
        leadMemberId: String? = null,
    ) {
        val body = mutableMapOf<String, JsonElement>(
            "roomId" to jsonString(roomId),
            "purpose" to jsonString(purpose),
            "notes" to jsonString(notes),
            "routing" to jsonString(routing),
        )
        leadMemberId?.takeIf { it.isNotBlank() }?.let { body["leadMemberId"] = jsonString(it) }
        post("/api/rooms/context", jsonObjectOf(body), timeout = 65)
    }

    suspend fun open(
        roomId: String,
        sinceSeq: Long? = null,
        beforeSeq: Long? = null,
        limit: Int? = null,
        statusOnly: Boolean = false,
    ): RoomOpenResponse {
        val body = mutableMapOf<String, JsonElement>("roomId" to jsonString(roomId))
        sinceSeq?.let { body["sinceSeq"] = jsonNumber(it) }
        beforeSeq?.let { body["beforeSeq"] = jsonNumber(it) }
        limit?.let { body["limit"] = jsonNumber(it) }
        if (statusOnly) body["statusOnly"] = jsonBool(true)
        return decode(post("/api/rooms/open", jsonObjectOf(body), timeout = 90))
    }

    suspend fun send(
        roomId: String,
        text: String,
        eventId: String = UUID.randomUUID().toString(),
        attachments: List<JsonObject> = emptyList(),
    ): RoomSendResponse {
        val fields = linkedMapOf<String, JsonElement>(
            "roomId" to jsonString(roomId),
            "eventId" to jsonString(eventId),
            "text" to jsonString(text),
        )
        if (attachments.isNotEmpty()) {
            fields["attachments"] = kotlinx.serialization.json.JsonArray(attachments)
        }
        return decode(post("/api/rooms/send", jsonObjectOf(fields), timeout = 90))
    }

    private suspend fun control(roomId: String, fields: Map<String, JsonElement>, timeout: Long = 90): RoomControlResponse =
        decode(
            post(
                "/api/rooms/control",
                jsonObjectOf(fields + ("roomId" to jsonString(roomId))),
                timeout,
            ),
        )

    suspend fun stop(roomId: String, cancelId: String? = null): RoomControlResponse {
        val fields = mutableMapOf<String, JsonElement>("action" to jsonString("stop"))
        cancelId?.let { fields["cancelId"] = jsonString(it) }
        return control(roomId, fields)
    }

    suspend fun continueDiscussion(roomId: String, discussionEventId: String): RoomControlResponse =
        control(
            roomId,
            mapOf(
                "action" to jsonString("continue"),
                "discussionEventId" to jsonString(discussionEventId),
            ),
        )

    suspend fun retry(roomId: String, taskId: String, memberId: String? = null, executionGeneration: Int? = null): RoomControlResponse {
        val fields = mutableMapOf<String, JsonElement>(
            "action" to jsonString("retry"),
            "taskId" to jsonString(taskId),
        )
        memberId?.let { fields["memberId"] = jsonString(it) }
        executionGeneration?.let { fields["executionGeneration"] = jsonNumber(it) }
        return control(roomId, fields)
    }

    suspend fun approve(
        roomId: String,
        memberId: String,
        taskId: String,
        requestId: String,
        executionGeneration: Int,
        choice: String,
    ): RoomControlResponse =
        control(
            roomId,
            mapOf(
                "action" to jsonString("approve"),
                "memberId" to jsonString(memberId),
                "taskId" to jsonString(taskId),
                "requestId" to jsonString(requestId),
                "executionGeneration" to jsonNumber(executionGeneration),
                "choice" to jsonString(choice),
            ),
        )

    suspend fun members(roomId: String, members: List<RoomMemberSpec>, eventId: String = UUID.randomUUID().toString()): RoomMembersResponse {
        val memberValues = members.map { member ->
            if (member.displayName.isNullOrBlank()) {
                jsonString(member.profile)
            } else {
                jsonObjectOf(
                    mapOf(
                        "profile" to jsonString(member.profile),
                        "displayName" to jsonString(member.displayName),
                    ),
                )
            }
        }
        return decode(
            post(
                "/api/rooms/members",
                jsonObjectOf(
                    mapOf(
                        "roomId" to jsonString(roomId),
                        "eventId" to jsonString(eventId),
                        "members" to kotlinx.serialization.json.JsonArray(memberValues),
                    ),
                ),
                timeout = 90,
            ),
        )
    }

    suspend fun rename(roomId: String, name: String, eventId: String = UUID.randomUUID().toString()): RoomRenameResponse =
        decode(
            post(
                "/api/rooms/rename",
                jsonObjectOf(
                    mapOf(
                        "roomId" to jsonString(roomId),
                        "eventId" to jsonString(eventId),
                        "name" to jsonString(name),
                    ),
                ),
            ),
        )

    suspend fun context(
        roomId: String,
        purpose: String = "",
        notes: String = "",
        routing: String? = null,
        leadMemberId: String? = null,
        eventId: String = UUID.randomUUID().toString(),
    ): RoomContextResponse {
        val body = mutableMapOf(
            "roomId" to jsonString(roomId),
            "eventId" to jsonString(eventId),
            "purpose" to jsonString(purpose),
            "notes" to jsonString(notes),
        )
        routing?.let { body["routing"] = jsonString(it) }
        leadMemberId?.let { body["leadMemberId"] = jsonString(it) }
        return decode(post("/api/rooms/context", jsonObjectOf(body), timeout = 90))
    }

    suspend fun disband(roomId: String, cancelId: String? = null): RoomDisbandResponse {
        val body = mutableMapOf<String, JsonElement>("roomId" to jsonString(roomId))
        cancelId?.let { body["cancelId"] = jsonString(it) }
        return decode(post("/api/rooms/disband", jsonObjectOf(body), timeout = 130))
    }

    /**
     * Consume /api/rooms/events until the coroutine is cancelled or the stream ends.
     * Malformed payloads are ignored; heartbeats never reach the SSEParser as data frames.
     */
    suspend fun events(onEvent: suspend (RoomChangeEvent) -> Unit) = withContext(Dispatchers.IO) {
        val request = request("/api/rooms/events", "GET")
            .newBuilder()
            .header("Accept", "text/event-stream")
            .build()
        val call = client(0).newCall(request)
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
                    } catch (error: IOException) {
                        if (!isActive) break else throw error
                    }
                    if (read < 0) break
                    for (index in 0 until read) {
                        val data = parser.feed(buffer[index]) ?: continue
                        if (!isActive) return@withContext
                        val decoded = runCatching {
                            BridgeJson.decodeFromString<RoomChangeEvent>(String(data, Charsets.UTF_8))
                        }.getOrNull() ?: continue
                        onEvent(decoded)
                    }
                }
            }
        } catch (error: IOException) {
            if (!isActive) return@withContext
            throw error
        }
    }

    companion object {
        private val JSON = "application/json".toMediaType()

        /**
         * Build a room client from the process-wide pairing already configured for the app.
         * BridgeClient keeps its constructor credentials private and is frozen by another lane;
         * PairingModel configures MediaFetcher atomically before publishing that client, making
         * this the existing credential provider that does not require edits to either frozen file.
         */
        fun fromConfiguredBridge(unauthorized: () -> Unit = {}): RoomsApi? {
            val mediaBase = MediaFetcher.url("") ?: return null
            val baseURL = mediaBase.removeSuffix("/api/media/")
            if (baseURL == mediaBase || baseURL.isEmpty()) return null
            val header = MediaFetcher.authHeader() ?: return null
            if (!header.startsWith("Bearer ")) return null
            val token = header.removePrefix("Bearer ")
            if (token.isEmpty()) return null
            return RoomsApi(baseURL, token, unauthorized)
        }
    }
}
