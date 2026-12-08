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
import app.frange.kit.jsonBool
import app.frange.kit.jsonString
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

    suspend fun load(refreshPresence: Boolean = true) = coroutineScope {
        loading = true
        error = null
        val profileJob = launch { loadProfile() }
        val cronJob = launch { loadCron() }
        val presenceJob = if (refreshPresence) {
            launch { presence = presenceService.readOne(BotPresenceTarget(profile, canonicalId)) }
        } else null
        profileJob.join()
        cronJob.join()
        presenceJob?.join()
        loading = false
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
        try {
            val params = mutableMapOf(
                "action" to jsonString(if (job.paused) "resume" else "pause"),
                "name" to jsonString(job.id),
            )
            cronMutationProfile?.let { params["profile"] = jsonString(it) }
            client.rpcResult("cron.manage", params, timeoutMs = 60_000)
            loadCron()
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = "Couldn’t update cron job — ${BridgeFailure.friendly(e, client.host)}"
        }
    }

    private fun formatModel(model: String?, provider: String?): String {
        if (model == null && provider == null) return "inherits the profile default model"
        if (model == null) return "provider $provider"
        val pretty = ModelNames.pretty(model)
        return if (provider == null) "$pretty  ·  $model" else "$pretty  ·  $provider  ·  $model"
    }
}
