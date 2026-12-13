package app.frange.store

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.frange.bridge.BotPresenceService
import app.frange.bridge.BridgeClient
import app.frange.bridge.BridgeFailure
import app.frange.kit.BotCronJob
import app.frange.kit.BotDetailParser
import app.frange.kit.BotMcpServerEntry
import app.frange.kit.BotPresenceState
import app.frange.kit.BotPresenceTarget
import app.frange.kit.BotSkillEntry
import app.frange.kit.BotToolsetEntry
import app.frange.kit.ModelNames
import app.frange.kit.ModelProvider
import app.frange.kit.jsonArrayOf
import app.frange.kit.jsonBool
import app.frange.kit.jsonNumber
import app.frange.kit.jsonObject
import app.frange.kit.jsonObjectOf
import app.frange.kit.jsonString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

class BotDetailModel(
    private val client: BridgeClient,
    val profile: String,
    val title: String,
    private val canonicalId: String?,
    initialPresence: BotPresenceState = BotPresenceState.Unknown,
) {
    private val presenceService = BotPresenceService(client)
    private var cronMutationProfile: String? = null
    private var loadedFallbacks: JsonArray? = null
    private var loadedFallbackProvider = ""
    private var loadedFallbackModel = ""
    private var configLoaded = false

    var presence by mutableStateOf(initialPresence)
    var description by mutableStateOf("")
        private set
    var modelText by mutableStateOf("loading…")
        private set
    var soul by mutableStateOf("")
        private set
    var skills by mutableStateOf<List<BotSkillEntry>>(emptyList())
        private set
    var toolsets by mutableStateOf<List<BotToolsetEntry>>(emptyList())
        private set
    var mcpServers by mutableStateOf<List<BotMcpServerEntry>>(emptyList())
        private set
    var cronJobs by mutableStateOf<List<BotCronJob>>(emptyList())
        private set
    var cronNote by mutableStateOf("Loading cron jobs…")
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var loading by mutableStateOf(false)
        private set
    var editProvider by mutableStateOf("")
    var editModel by mutableStateOf("")
    /** The profile's own thinking level; blank means "whatever the profile/model default is". */
    var editReasoning by mutableStateOf("")
    /** A deliberate `model.context_length` pin, or null to use the model's advertised window. */
    var editContextLength by mutableStateOf<Int?>(null)
    var editFallbackProvider by mutableStateOf("")
    var editFallbackModel by mutableStateOf("")
    var editSoul by mutableStateOf("")
    var editSeatable by mutableStateOf(true)
    /** Every route this bot can be pointed at, with the per-model picker metadata the gateway sends. */
    var botProviders by mutableStateOf<List<ModelProvider>>(emptyList())
    var loadingProviders by mutableStateOf(false)
        private set
    var providersError by mutableStateOf<String?>(null)
        private set
    var savingConfig by mutableStateOf(false)
        private set
    var configStatus by mutableStateOf<String?>(null)
        private set
    var newBotName by mutableStateOf("")
    var newBotProvider by mutableStateOf("nvidia")
    var newBotModel by mutableStateOf("nvidia/nemotron-3.5-lightning-30b-a3b")
    var newBotFallbackProvider by mutableStateOf("openai-codex")
    var newBotFallbackModel by mutableStateOf("gpt-6-luna")
    var newBotSoul by mutableStateOf("")
    var newBotSeatable by mutableStateOf(true)
    var creatingBot by mutableStateOf(false)
        private set
    var createStatus by mutableStateOf<String?>(null)
        private set

    suspend fun load(refreshPresence: Boolean = true) = coroutineScope {
        loading = true
        error = null
        val profileJob = launch { loadProfile() }
        val configJob = launch { loadConfig() }
        val cronJob = launch { loadCron() }
        val presenceJob = if (refreshPresence) {
            launch { presence = presenceService.readOne(BotPresenceTarget(profile, canonicalId)) }
        } else null
        profileJob.join()
        configJob.join()
        cronJob.join()
        presenceJob?.join()
        loading = false
    }

    private suspend fun loadConfig() {
        try {
            val cfg = client.botConfig(profile)
            editProvider = cfg["provider"]?.jsonPrimitive?.contentOrNull.orEmpty()
            editModel = cfg["model"]?.jsonPrimitive?.contentOrNull.orEmpty()
            editReasoning = cfg["reasoningEffort"]?.jsonPrimitive?.contentOrNull.orEmpty()
            editContextLength = cfg["contextLength"]?.jsonPrimitive?.intOrNull
            editSoul = cfg["soul"]?.jsonPrimitive?.contentOrNull ?: soul
            editSeatable = cfg["seatable"]?.jsonPrimitive?.booleanOrNull ?: true
            val fbs = cfg["fallbackProviders"] as? JsonArray ?: JsonArray(emptyList())
            loadedFallbacks = fbs
            val first = fbs.firstOrNull() as? JsonObject
            editFallbackProvider = first?.get("provider")?.jsonPrimitive?.contentOrNull.orEmpty()
            editFallbackModel = first?.get("model")?.jsonPrimitive?.contentOrNull.orEmpty()
            loadedFallbackProvider = editFallbackProvider
            loadedFallbackModel = editFallbackModel
            configLoaded = true
        } catch (_: CancellationException) {
            throw CancellationException()
        } catch (e: Exception) {
            configLoaded = false
            error = "Couldn’t load bot settings — ${BridgeFailure.friendly(e, client.host)}"
        }
    }

    /** The routes this bot can be pointed at (its own profile scope), for the model picker. */
    suspend fun loadProviders(refresh: Boolean = false) {
        if (loadingProviders) return
        loadingProviders = true
        providersError = null
        try {
            botProviders = client.providers(refresh = refresh, profile = profile).providers.orEmpty()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            providersError = BridgeFailure.friendly(e, client.host)
        } finally {
            loadingProviders = false
        }
    }

    suspend fun saveConfig() {
        if (savingConfig || !configLoaded) return
        savingConfig = true
        configStatus = null
        error = null
        try {
            val fields = mutableMapOf(
                "profile" to jsonString(profile),
                "soul" to jsonString(editSoul),
                "provider" to jsonString(editProvider.trim()),
                "model" to jsonString(editModel.trim()),
                "seatable" to jsonBool(editSeatable),
                // Sent explicitly, null included, so clearing a level or a cap is a real clear
                // rather than "leave whatever is on disk".
                "reasoningEffort" to (editReasoning.trim().takeIf { it.isNotEmpty() }?.let { jsonString(it) } ?: JsonNull),
                "contextLength" to (editContextLength?.let { jsonNumber(it.toLong()) } ?: JsonNull),
            )
            val fallbacks = fallbacksForSave(
                configLoaded, loadedFallbacks, loadedFallbackProvider, loadedFallbackModel,
                editFallbackProvider, editFallbackModel,
            )
            if (fallbacks != null) fields["fallbackProviders"] = fallbacks
            val body = JsonObject(fields)
            client.saveBotConfig(body)
            soul = editSoul
            configStatus = "Saved persona, model, thinking level & context."
            loadProfile()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = "Couldn’t save bot config — ${BridgeFailure.friendly(e, client.host)}"
        } finally {
            savingConfig = false
        }
    }

    suspend fun createBot() {
        if (creatingBot || newBotName.isBlank()) return
        creatingBot = true
        createStatus = null
        error = null
        try {
            val cleanName = newBotName.trim().lowercase()
            val fbs = if (newBotFallbackProvider.isNotBlank() && newBotFallbackModel.isNotBlank()) {
                listOf(jsonObject("provider" to jsonString(newBotFallbackProvider.trim()), "model" to jsonString(newBotFallbackModel.trim())))
            } else emptyList()
            val body = JsonObject(mapOf(
                "name" to jsonString(cleanName),
                "provider" to jsonString(newBotProvider.trim()),
                "model" to jsonString(newBotModel.trim()),
                "soul" to jsonString(newBotSoul),
                "seatable" to jsonBool(newBotSeatable),
                "fallbackProviders" to jsonArrayOf(fbs),
            ))
            client.createBot(body)
            createStatus = "Created @$cleanName (ready for DMs & rooms)."
            newBotName = ""
            newBotSoul = ""
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = "Couldn’t create friend — ${BridgeFailure.friendly(e, client.host)}"
        } finally {
            creatingBot = false
        }
    }

    private suspend fun loadProfile() {
        try {
            val res = client.rpcResult("profiles.describe", mapOf("name" to jsonString(profile)), timeoutMs = 60_000)
            val detail = BotDetailParser.parseProfile(res)
            description = detail.description
            soul = detail.soul
            skills = detail.skills
            toolsets = detail.toolsets
            mcpServers = detail.mcpServers
            modelText = formatModel(detail.modelDefault, detail.modelProvider)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = "Couldn’t load bot details — ${BridgeFailure.friendly(e, client.host)}"
        }
    }

    private suspend fun loadCron() {
        try {
            val baseParams = mapOf("action" to jsonString("list"), "include_disabled" to jsonBool(true))
            val res = try {
                client.rpcResult("cron.manage", baseParams + ("profile" to jsonString(profile)), timeoutMs = 60_000)
            } catch (e: Exception) {
                if (e.message.orEmpty().contains("profile_mismatch", ignoreCase = true)) {
                    client.rpcResult("cron.manage", baseParams, timeoutMs = 60_000)
                } else {
                    throw e
                }
            }
            ensureCronSuccess(res, "list")
            cronJobs = BotDetailParser.parseCronJobs(res)
            val scoped = BotDetailParser.cronScoped(res)
            cronMutationProfile = scoped
            cronNote = when {
                scoped == profile -> "Jobs in $title’s cron store."
                scoped != null -> "Jobs in the $scoped profile’s cron store; the rows do not say that any belong to $title."
                profile == "default" -> "Jobs in the default profile’s cron store. Rows do not carry a profile field."
                else -> "The bridge can read only the launch profile’s cron store here; it cannot say which jobs belong to $title. Pause/resume acts on the launch-profile job shown."
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            cronNote = "Cron couldn’t load — ${BridgeFailure.friendly(e, client.host)}"
        }
    }

    suspend fun toggleCron(job: BotCronJob) {
        error = null
        try {
            val params = mutableMapOf(
                "action" to jsonString(if (job.paused) "resume" else "pause"),
                "name" to jsonString(job.id),
            )
            cronMutationProfile?.let { params["profile"] = jsonString(it) }
            val result = client.rpcResult("cron.manage", params, timeoutMs = 60_000)
            ensureCronSuccess(result, if (job.paused) "resume" else "pause")
            loadCron()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = "Couldn’t update cron job — ${BridgeFailure.friendly(e, client.host)}"
        }
    }

    private fun ensureCronSuccess(result: kotlinx.serialization.json.JsonElement?, action: String) {
        val obj = result as? JsonObject ?: return
        val message = obj["error"]?.jsonPrimitive?.contentOrNull
        val failed = obj["success"]?.jsonPrimitive?.booleanOrNull == false
        if (!message.isNullOrBlank() || failed) throw IllegalStateException(message ?: "Cron $action failed.")
    }

    private fun fallbacksForSave(
        loaded: Boolean,
        original: JsonArray?,
        oldProvider: String,
        oldModel: String,
        provider: String,
        model: String,
    ): kotlinx.serialization.json.JsonElement? {
        if (!loaded) return null
        val cleanProvider = provider.trim()
        val cleanModel = model.trim()
        if (cleanProvider == oldProvider.trim() && cleanModel == oldModel.trim()) return original ?: JsonArray(emptyList())
        val entries = if (cleanProvider.isNotEmpty() && cleanModel.isNotEmpty()) {
            listOf(jsonObject("provider" to jsonString(cleanProvider), "model" to jsonString(cleanModel)))
        } else emptyList()
        return jsonArrayOf(entries)
    }

    private fun formatModel(model: String?, provider: String?): String {
        if (model == null && provider == null) return "inherits the profile default model"
        if (model == null) return "provider $provider"
        val pretty = ModelNames.pretty(model)
        return if (provider == null) "$pretty  ·  $model" else "$pretty  ·  $provider  ·  $model"
    }
}
