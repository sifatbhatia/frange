package app.frange.store

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.frange.RunService
import app.frange.bridge.BridgeClient
import app.frange.bridge.BridgeFailure
import app.frange.bridge.Connection
import app.frange.bridge.ConnectionMonitor
import app.frange.kit.*
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.job
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonElement

data class Attachment(
    val name: String,
    val mimeType: String,
    val data: ByteArray,
) {
    val id: String = UUID.randomUUID().toString()

    /** Out-of-band `/api/uploads` progress; chips read this, Send waits on it. */
    var upload by mutableStateOf<Upload>(Upload.Uploading)

    sealed interface Upload {
        data object Uploading : Upload
        data class Ready(val uploadId: String, val at: Long) : Upload
        data class Failed(val message: String) : Upload
    }

    companion object {
        const val MAX_COUNT = 10
        /** Bridge keeps uploads for 60 min; re-upload a little before that. */
        const val UPLOAD_TTL_MS = 50L * 60 * 1000

        fun make(name: String, mimeType: String, data: ByteArray): Attachment {
            if (data.isEmpty()) throw BridgeFailure.EmptyFile()
            return Attachment(name, mimeType, data)
        }
    }

    override fun equals(other: Any?) = other is Attachment && other.id == id
    override fun hashCode() = id.hashCode()
}

class ChatModel(
    private val client: BridgeClient,
    private val settings: SettingsModel,
    private val scope: CoroutineScope,
) {
    val bridgeHost: String get() = client.host
    val bridgeClient: BridgeClient get() = client
    val terminalUrl: String? get() = if (isTerminal) client.terminalUrl(threadID) else null
    var isTerminal by mutableStateOf(false)
        private set

    var transcript by mutableStateOf(newTranscript())
        private set
    var transcriptTick by mutableLongStateOf(0L)
        private set
    var threadID by mutableStateOf(UUID.randomUUID().toString())
        private set
    var selection by mutableStateOf<String?>(null)
        private set
    var title by mutableStateOf("Interfrange")
        private set
    var modelName by mutableStateOf<String?>(null)
        private set
    /** This conversation's thinking level as the gateway reports it; null = the profile's level. */
    var reasoningEffort by mutableStateOf<String?>(null)
        private set
    var fusionActive by mutableStateOf(false)
        private set
    var fusionRoutingActive by mutableStateOf(false)
        private set
    var fusionRouteStatus by mutableStateOf<String?>(null)
        private set
    var turnMetricsStatus by mutableStateOf<String?>(null)
        private set
    var fusionDefaults by mutableStateOf<FusionDefaults?>(null)
        private set
    var fusionKeyAvailable by mutableStateOf(false)
        private set
    var fusionStatusLoaded by mutableStateOf(false)
        private set
    var workingSubagentCount by mutableIntStateOf(0)
        private set
    private val workingSubagents = mutableSetOf<String>()
    var agentName by mutableStateOf<String?>(null)
        private set
    var opening by mutableStateOf(false)
        private set
    var stopping by mutableStateOf(false)
        private set
    var steering by mutableStateOf(false)
        private set
    var completing by mutableStateOf(false)
        private set
    var finishedRuns by mutableIntStateOf(0)
        private set
    var agentThreadsVersion by mutableIntStateOf(0)
        private set
    var modelProviders by mutableStateOf<List<ModelProvider>>(emptyList())
        private set
    var loadingModels by mutableStateOf(false)
        private set
    var suggestions by mutableStateOf<List<SlashCompletions.Item>>(emptyList())
        private set
    var promptErrors by mutableStateOf<Map<String, String>>(emptyMap())
        private set
    var responding by mutableStateOf<Set<String>>(emptySet())
        private set
    var attachments by mutableStateOf<List<Attachment>>(emptyList())
        private set
    var lastSteer by mutableStateOf<SteerNote?>(null)
        private set
    var draft by mutableStateOf("")
    var error by mutableStateOf<String?>(null)
    var showModels by mutableStateOf(false)

    private var remoteRunning by mutableStateOf(false)
    private var remoteTask: Job? = null
    private val monitor = ConnectionMonitor(client, scope)

    /** Reachability of the PC, for the banner: quiet while Connected. */
    val connection: Connection get() = monitor.state

    fun setForeground(foreground: Boolean) {
        monitor.setForeground(foreground)
        if (foreground) monitor.pollNow()
    }
    private var pendingOpen: UUID? = null
    private var steerExpiry: Job? = null
    private var runJob by mutableStateOf<Job?>(null)
    private val uploadJobs = mutableMapOf<String, Job>()

    val isRunning: Boolean get() = runJob != null || remoteRunning
    val canChangeThread: Boolean get() = !isRunning && !stopping && !opening && !completing && !steering

    data class SteerNote(val text: String, val itemID: String, val id: UUID = UUID.randomUUID())

    sealed interface Destination {
        data class Session(val id: String, val title: String) : Destination
        data class Bot(val profile: String, val title: String) : Destination
        data class AgentThreadDest(val id: String, val title: String, val name: String?) : Destination
        data class NewAgent(val id: String, val name: String, val project: String?) : Destination
    }

    private fun newTranscript(items: List<ChatItem> = emptyList()) =
        Transcript(items).also { it.onChange = { transcriptTick++ } }

    private var exists = false
    private var storedSessionID: String? = null

    private fun notifierSelection(): String? =
        selection ?: storedSessionID?.let { "session:$it" }

    private fun beginRunNotification() {
        val thread = threadID
        RunNotifier.begin(thread, title, notifierSelection())
        RunNotifier.stopHandler = { id ->
            if (id == thread) stop()
        }
        RunService.start(settings.appContext)
    }

    private fun updateRunNotification(phase: RunNotifier.Phase, detail: String? = null) {
        val state = RunNotifier.state.value
        if (state?.threadId == threadID && !state.terminal) {
            RunNotifier.update(phase, detail, title, notifierSelection())
        }
    }

    private fun replyPreview(): String? =
        transcript.items.asReversed()
            .mapNotNull { (it.content as? ChatItem.Content.Assistant)?.text }
            .firstOrNull { it.isNotBlank() }
            ?.take(80)

    private fun endRunNotification(
        phase: RunNotifier.Phase,
        detail: String? = null,
        includeReply: Boolean = false,
    ) {
        val state = RunNotifier.state.value
        if (state?.threadId == threadID) {
            RunNotifier.end(phase, detail, if (includeReply) replyPreview() else null)
        }
    }

    fun newChat() {
        if (!canChangeThread) return
        reset()
        settings.play(SettingsModel.Sound.NewChat)
    }

    /** A local draft has a client-generated ID but no server session to resume yet. */
    fun adoptDraft(id: String) {
        if (!exists && canChangeThread && id.isNotBlank()) threadID = id
    }

    val hasServerThread: Boolean get() = exists

    private fun reset() {
        threadID = UUID.randomUUID().toString()
        title = "Interfrange"
        selection = null
        modelName = null
        fusionActive = false
        fusionRoutingActive = false
        fusionRouteStatus = null
        updateWorkingSubagents(emptyList())
        agentName = null
        isTerminal = false
        exists = false
        storedSessionID = null
        remoteRunning = false
        transcript = newTranscript()
        draft = ""
        uploadJobs.values.forEach { it.cancel() }
        uploadJobs.clear()
        attachments = emptyList()
        suggestions = emptyList()
        promptErrors = emptyMap()
        responding = emptySet()
        lastSteer = null
        error = null
    }

    fun open(destination: Destination) {
        if (!canChangeThread) return
        opening = true
        error = null
        val ticket = UUID.randomUUID()
        pendingOpen = ticket
        scope.launch {
            try {
                val label: String
                val key: String
                val fallbackAgent: String?
                when (destination) {
                    is Destination.Session -> { label = destination.title; key = "session:" + destination.id; fallbackAgent = null }
                    is Destination.Bot -> { label = destination.title; key = "bot:" + destination.profile; fallbackAgent = null }
                    is Destination.AgentThreadDest -> { label = destination.title; key = "agentThread:" + destination.id; fallbackAgent = destination.name }
                    is Destination.NewAgent -> { label = destination.name; key = "agent:" + destination.id; fallbackAgent = destination.name }
                }

                if (destination is Destination.NewAgent) {
                    val result = client.startAgent(destination.id, destination.project)
                    if (pendingOpen != ticket) return@launch
                    val threadId = result.threadId
                    if (threadId.isNullOrEmpty()) throw BridgeFailure.Missing("an agent thread ID")
                    reset()
                    threadID = threadId
                    selection = "agentThread:$threadId"
                    agentName = fallbackAgent
                    isTerminal = result.transport == "terminal"
                    modelName = fallbackAgent
                    agentThreadsVersion += 1
                } else {
                    val result = fetch(destination)
                    if (pendingOpen != ticket) return@launch
                    val threadId = result.threadId
                    if (threadId.isNullOrEmpty()) throw BridgeFailure.Missing("a thread ID")
                    reset()
                    threadID = threadId
                    selection = key
                    if (destination is Destination.Session) storedSessionID = result.sessionId
                    openSessionID = result.sessionId
                    transcript = newTranscript(HistoryBuilder.build(result.messages.orEmpty()))
                    agentName = result.agent?.name ?: result.agent?.id ?: fallbackAgent
                    isTerminal = result.agent?.transport == "terminal"
                    modelName = result.info?.get("model")?.str ?: agentName
                    reasoningEffort = result.info?.get("reasoning_effort")?.str
                    fusionRoutingActive = agentName == null && result.info?.get("fusion_routing")?.bool == true
                    fusionActive = agentName == null && result.info?.get("fusion_active")?.bool == true
                    updateWorkingSubagents(result.info?.get("active_subagents").arr?.mapNotNull { it.str }.orEmpty())
                    if (result.running == true) {
                        transcript.beginRun(now())
                        remoteRunning = true
                        beginRunNotification()
                        watchRemote(destination, threadId)
                    }
                }
                title = label
                if (RunNotifier.state.value?.threadId == threadID) RunNotifier.rename(label)
                exists = true
                if (destination is Destination.Bot) settings.play(SettingsModel.Sound.Bot)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (pendingOpen == ticket) error = BridgeFailure.friendly(e, client.host)
            } finally {
                if (pendingOpen == ticket) opening = false
            }
        }
    }

    private suspend fun fetch(destination: Destination, statusOnly: Boolean = false): OpenThreadResponse = when (destination) {
        is Destination.Session -> client.open(destination.id, statusOnly)
        is Destination.AgentThreadDest -> client.open(destination.id, statusOnly)
        is Destination.Bot -> client.openBot(destination.profile, statusOnly)
        is Destination.NewAgent -> throw BridgeFailure.InvalidResponse()
    }

    /** The session the open thread's history came from: tool outputs left out of it are fetched against it. */
    private var openSessionID: String? = null

    /** A tool output the history marked pending, fetched when its fold opens. */
    suspend fun toolOutput(toolCallId: String): String? = openSessionID?.let { client.toolResult(it, toolCallId) }

    private fun watchRemote(destination: Destination, thread: String) {
        remoteTask?.cancel()
        remoteTask = scope.launch {
            try {
                while (isActive) {
                    delay(3000)
                    if (threadID != thread) return@launch
                    // Running state only: the whole history is read once, when the reply has finished.
                    val result = fetch(destination, statusOnly = true)
                    result.info?.get("model")?.str?.let { modelName = it }
                    result.info?.get("reasoning_effort")?.str?.let { reasoningEffort = it }
                    fusionRoutingActive = agentName == null && result.info?.get("fusion_routing")?.bool == true
                    fusionActive = agentName == null && result.info?.get("fusion_active")?.bool == true
                    updateWorkingSubagents(result.info?.get("active_subagents").arr?.mapNotNull { it.str }.orEmpty())
                    if (result.running != true) {
                        val finished = fetch(destination)
                        if (threadID != thread) return@launch
                        transcript = newTranscript(HistoryBuilder.build(finished.messages.orEmpty()))
                        remoteRunning = false
                        lastSteer = null
                        finishedRuns += 1
                        endRunNotification(RunNotifier.Phase.Done, includeReply = true)
                        return@launch
                    }
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                updateWorkingSubagents(emptyList())
                error = BridgeFailure.friendly(e, client.host)
                endRunNotification(RunNotifier.Phase.Failed, BridgeFailure.friendly(e, client.host).take(60))
            }
        }
    }

    fun add(attachment: Attachment) {
        if (attachments.size >= Attachment.MAX_COUNT) {
            error = "You can attach up to ${Attachment.MAX_COUNT} files at a time."
            return
        }
        attachments = attachments + attachment
        error = null
        queueUpload(attachment)
    }

    fun remove(attachment: Attachment) {
        uploadJobs.remove(attachment.id)?.cancel()
        attachments = attachments.filter { it.id != attachment.id }
    }

    /** Retries a failed upload (chip tap). */
    fun retryUpload(attachment: Attachment) {
        queueUpload(attachment)
    }

    private fun queueUpload(attachment: Attachment) {
        uploadJobs[attachment.id]?.cancel()
        attachment.upload = Attachment.Upload.Uploading
        uploadJobs[attachment.id] = scope.launch {
            try {
                val id = client.upload(attachment.name, attachment.mimeType, attachment.data)
                attachment.upload = Attachment.Upload.Ready(id, System.currentTimeMillis())
            } catch (e: CancellationException) {
                attachment.upload = Attachment.Upload.Uploading
                throw e
            } catch (e: Exception) {
                attachment.upload = Attachment.Upload.Failed(BridgeFailure.friendly(e, client.host))
            } finally {
                uploadJobs.remove(attachment.id)
            }
        }
    }

    /** Waits for eager uploads; throws the first failure so Send can bail without starting a run. */
    private suspend fun ensureUploaded(files: List<Attachment>) {
        for (file in files) {
            uploadJobs[file.id]?.join()
            when (val state = file.upload) {
                is Attachment.Upload.Failed -> throw BridgeFailure.Failed(state.message)
                is Attachment.Upload.Ready ->
                    if (System.currentTimeMillis() - state.at >= Attachment.UPLOAD_TTL_MS) {
                        val id = client.upload(file.name, file.mimeType, file.data)
                        file.upload = Attachment.Upload.Ready(id, System.currentTimeMillis())
                    }
                Attachment.Upload.Uploading -> {
                    val id = client.upload(file.name, file.mimeType, file.data)
                    file.upload = Attachment.Upload.Ready(id, System.currentTimeMillis())
                }
            }
        }
    }

    fun send() {
        if (stopping || steering || opening || completing) return
        val text = draft.trim()
        if (isRunning) {
            if (lastSteer != null && attachments.isEmpty()) {
                scope.launch { redirect() }
                return
            }
            if (attachments.isNotEmpty()) {
                error = "Files can be sent once the reply has finished."
                return
            }
            if (text.isNotEmpty() && agentName != null) {
                scope.launch { interruptWith(text) }
                return
            }
            if (text.isNotEmpty()) scope.launch { steer(text) }
            return
        }
        if (text.isEmpty() && attachments.isEmpty()) return
        if (attachments.isNotEmpty() && agentName != null) {
            error = "Coding agents do not accept attachments yet."
            return
        }
        draft = ""
        suggestions = emptyList()
        if (attachments.isEmpty() && text.startsWith("/")) {
            scope.launch { slash(text) }
        } else {
            val files = attachments
            attachments = emptyList()
            scope.launch {
                // Bubble first, upload second: the user sees their message and its real media
                // the instant they hit send — a large file's upload must not hold it hostage.
                // If the upload fails the bubble comes back down and the draft is restored,
                // exactly the dance steer() already does.
                val media = stageSentMedia(files)
                val optimistic = transcript.appendUser(text, emptyList(), media)
                try {
                    ensureUploaded(files)
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    transcript.removeUser(optimistic)
                    attachments = files
                    if (draft.isEmpty()) draft = text
                    error = BridgeFailure.friendly(e, client.host)
                    return@launch
                }
                startRun(text, files, media, userAlreadyAppended = true)
            }
        }
    }

    fun sendGeneratedPrompt(text: String) {
        val trimmed = text.trim()
        if (!canChangeThread || trimmed.isEmpty()) return
        startRun(trimmed, emptyList())
    }

    /** Where this thread can be reopened, or null for a chat the bridge has never seen. */
    private fun currentDestination(): Destination? {
        val sel = selection ?: return null
        return when {
            sel.startsWith("session:") -> Destination.Session(sel.removePrefix("session:"), title)
            sel.startsWith("bot:") -> Destination.Bot(sel.removePrefix("bot:"), title)
            sel.startsWith("agentThread:") -> Destination.AgentThreadDest(sel.removePrefix("agentThread:"), title, agentName)
            else -> null
        }
    }

    /**
     * A chat started here has no selection until it is reopened from history, but its
     * Hermes session exists once the run began: find it the way updateTitle does.
     */
    private suspend fun resolveDestination(thread: String): Destination? {
        currentDestination()?.let { return it }
        if (!exists || agentName != null) return null
        storedSessionID?.let { return Destination.Session(it, title) }
        val found = runCatching { client.threads() }.getOrNull()?.threads?.firstOrNull { it.threadId == thread }?.sessionId
        if (threadID != thread || found == null) return null
        storedSessionID = found
        return Destination.Session(found, title)
    }

    /**
     * The stream died but the bridge keeps the turn: retry the same open call with
     * backoff, then either reattach (watchRemote polls it to completion like the open
     * path) or take the finished transcript. Runs inside the run job, so Stop and
     * thread-switching cancel it through the existing fields. No Done/Failed
     * notification while retrying — the foreground notification keeps showing the run.
     */
    private suspend fun resumeRun(thread: String) {
        monitor.setReconnecting(true)
        try {
            for (wait in Reconnect.backoffMs) {
                delay(wait)
                val destination = resolveDestination(thread) ?: continue
                val result = try {
                    fetch(destination)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    null
                } ?: continue
                if (threadID != thread) return
                monitor.noteReachable(true)
                val messages = result.messages.orEmpty()
                // A still-running thread may have nothing stored: keep the bubbles on screen.
                if (Reconnect.shouldReplaceTranscript(result.running == true, messages.size)) {
                    transcript = newTranscript(HistoryBuilder.build(messages))
                }
                if (result.running == true) {
                    transcript.beginRun(now())
                    remoteRunning = true
                    watchRemote(destination, thread)
                }
                return
            }
            monitor.noteReachable(false)
            apply(RunEvent.RunError(BridgeFailure.friendly(java.net.SocketTimeoutException("unreachable"), client.host)))
        } finally {
            monitor.setReconnecting(false)
        }
    }

    /**
     * Mint a synthetic `local-` media ref per attachment and seed its bytes into MediaFetcher's
     * cache, so the optimistic bubble renders real thumbnails and openable file cards through
     * the ordinary media pipeline. Once the thread is re-read the bridge's own `frange-media:`
     * refs take over — these ids never cross the wire.
     */
    private suspend fun stageSentMedia(files: List<Attachment>): List<MediaRef> {
        if (files.isEmpty()) return emptyList()
        return withContext(Dispatchers.IO) {
            files.map { file ->
                val id = "local-" + UUID.randomUUID().toString().replace("-", "").take(16)
                MediaFetcher.seedLocal(id, file.data)
                // The content resolver often knows nothing better than octet-stream for a
                // webp/heic/… — the extension is the only honest hint for inline rendering.
                val mime = if (file.mimeType.isEmpty() || file.mimeType == "application/octet-stream")
                    MediaRef.inferMime(file.name) ?: file.mimeType.ifEmpty { "application/octet-stream" }
                else file.mimeType
                MediaRef(id = id, name = file.name, mime = mime, size = file.data.size.toLong())
            }
        }
    }

    private fun startRun(text: String, files: List<Attachment>, media: List<MediaRef> = emptyList(), userAlreadyAppended: Boolean = false) {
        error = null
        fusionRouteStatus = null
        if (title == "Interfrange" && text.isNotEmpty()) title = text.take(55)
        if (!userAlreadyAppended) transcript.appendUser(text, emptyList(), media)
        transcript.beginRun(now())
        beginRunNotification()
        settings.play(SettingsModel.Sound.Send)
        settings.hapticFeedback()
        val id = threadID

        val job = scope.launch(start = CoroutineStart.LAZY) {
            try {
                val content = upload(files, text)
                if (!isActive) return@launch
                exists = true
                client.run(id, content) { event -> apply(event) }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                if (isActive) {
                    val reopenable = currentDestination() != null || (exists && agentName == null)
                    if (Reconnect.isTransportFailure(e) && reopenable) {
                        resumeRun(id)
                    } else {
                        apply(RunEvent.RunError(BridgeFailure.friendly(e, client.host)))
                    }
                }
            } finally {
                if (runJob === coroutineContext.job) {
                    runJob = null
                    lastSteer = null
                    if (!remoteRunning) {
                        // A handed-off run is ended by watchRemote instead: no endRun here,
                        // no Done notification for a reply that is still being written.
                        updateWorkingSubagents(emptyList())
                        transcript.endRun(now())
                        finishedRuns += 1
                        if (RunNotifier.state.value?.threadId == id && RunNotifier.state.value?.terminal == false) {
                            endRunNotification(RunNotifier.Phase.Done, includeReply = true)
                        }
                    }
                }
            }
        }
        runJob = job
        job.start()
    }

    private suspend fun upload(files: List<Attachment>, text: String): JsonElement {
        if (files.isEmpty()) return jsonString(text)
        val parts = mutableListOf<JsonElement>()
        if (text.isNotEmpty()) {
            parts.add(jsonObject("type" to jsonString("text"), "text" to jsonString(text)))
        }
        for (file in files) {
            if (!scope.isActive) throw CancellationException()
            val ready = file.upload as? Attachment.Upload.Ready
            val id = if (ready != null && System.currentTimeMillis() - ready.at < Attachment.UPLOAD_TTL_MS) {
                ready.uploadId
            } else {
                client.upload(file.name, file.mimeType, file.data)
            }
            parts.add(
                jsonObject(
                    "type" to jsonString(if (file.mimeType.startsWith("image/")) "image" else "document"),
                    "source" to jsonObject(
                        "type" to jsonString("url"),
                        "value" to jsonString("upload:$id"),
                        "mimeType" to jsonString(file.mimeType),
                    ),
                    "metadata" to jsonObject("filename" to jsonString(file.name)),
                )
            )
        }
        return jsonArrayOf(parts)
    }

    private fun apply(event: RunEvent) {
        if (event is RunEvent.Custom && event.name == "hermes.subagent") {
            val id = event.value["id"].str
            if (id != null) {
                when (event.value["phase"].str) {
                    "running" -> workingSubagents.add(id)
                    "finished" -> workingSubagents.remove(id)
                }
                workingSubagentCount = workingSubagents.size
            }
        }
        if (event is RunEvent.Custom && event.name == "hermes.fusion" && agentName == null) {
            fusionActive = fusionRoutingActive || event.value["active"].bool == true
        }
        if (event is RunEvent.Custom && event.name == "hermes.fusion.route" && agentName == null) {
            fusionRoutingActive = true
            fusionActive = true
            val name = ModelNames.pretty(event.value["model"].str)
            fusionRouteStatus = when (event.value["reason"].str) {
                "unavailable" -> "$name · router unavailable"
                "uncertain" -> "$name · unsure, using lead"
                "private" -> "$name · using lead"
                "context" -> "$name · context unavailable"
                else -> "Routed to $name"
            }
        }
        if (event is RunEvent.Custom && event.name == "hermes.turn.metrics") {
            val ms = event.value["durationMs"].num?.toLong() ?: 0L
            val model = event.value["model"].str
            val cachePct = event.value["cacheHitPct"].num?.toInt()
            val parts = buildList {
                if (ms > 0L) add(if (ms < 1000L) "${ms}ms" else String.format("%.1fs", ms / 1000.0))
                if (!model.isNullOrBlank()) add(ModelNames.pretty(model))
                if (cachePct != null) add("$cachePct% cache")
            }
            turnMetricsStatus = parts.takeIf { it.isNotEmpty() }?.joinToString(" · ")
        }
        val heard = transcript.heardReply
        val lastID = transcript.items.lastOrNull()?.id
        transcript.apply(event, now())
        when (event) {
            RunEvent.RunStarted -> updateRunNotification(RunNotifier.Phase.Thinking)
            is RunEvent.ToolStart -> if (!event.name.startsWith("hermes_prompt_")) {
                val tool = event.name.removePrefix("hermes_").replace('_', ' ')
                updateRunNotification(RunNotifier.Phase.Tool, tool.takeIf { it.isNotEmpty() })
            }
            is RunEvent.ToolEnd -> {
                val last = transcript.items.lastOrNull()
                if (last?.id != lastID && last?.content is ChatItem.Content.PromptItem) {
                    val prompt = (last.content as ChatItem.Content.PromptItem).prompt
                    updateRunNotification(
                        if (prompt.kind == Prompt.Kind.Approval) RunNotifier.Phase.Approval else RunNotifier.Phase.Question,
                    )
                }
            }
            is RunEvent.ToolResult, RunEvent.ReasoningStart -> updateRunNotification(RunNotifier.Phase.Thinking)
            is RunEvent.TextStart -> updateRunNotification(RunNotifier.Phase.Replying)
            is RunEvent.Custom -> if (event.name == "hermes.request.settled") {
                updateRunNotification(RunNotifier.Phase.Thinking)
            }
            RunEvent.RunFinished -> endRunNotification(RunNotifier.Phase.Done, includeReply = true)
            is RunEvent.RunError -> endRunNotification(
                RunNotifier.Phase.Failed,
                event.message.take(60),
            )
            else -> Unit
        }
        if (transcript.heardReply && !heard) settings.play(SettingsModel.Sound.Receive, 0.15f)
        when (event) {
            is RunEvent.ToolEnd -> {
                if (transcript.items.lastOrNull()?.id != lastID &&
                    transcript.items.lastOrNull()?.content is ChatItem.Content.PromptItem
                ) {
                    settings.play(SettingsModel.Sound.Attention)
                }
            }
            RunEvent.RunFinished -> settings.play(SettingsModel.Sound.Done, 0.15f)
            is RunEvent.RunError -> settings.play(SettingsModel.Sound.Error)
            else -> Unit
        }
    }

    private fun updateWorkingSubagents(ids: List<String>) {
        workingSubagents.clear()
        workingSubagents.addAll(ids)
        workingSubagentCount = workingSubagents.size
    }

    private suspend fun steer(text: String) {
        val id = threadID
        steering = true
        error = null
        draft = ""
        val item = transcript.appendUser(text)
        try {
            val response = client.steer(id, text)
            if (response.status != "queued") {
                throw BridgeFailure.BadStatus(200, response.reason ?: "This turn cannot take a note. Stop it, then send again.")
            }
            if (!isRunning) return
            val note = SteerNote(text, item)
            lastSteer = note
            settings.play(SettingsModel.Sound.Steer)
            steerExpiry?.cancel()
            steerExpiry = scope.launch {
                delay(4000)
                if (lastSteer?.id == note.id) lastSteer = null
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            transcript.removeUser(item)
            if (draft.isEmpty()) draft = text
            error = BridgeFailure.friendly(e, client.host)
        } finally {
            steering = false
        }
    }

    private suspend fun redirect() {
        val note = lastSteer ?: return
        lastSteer = null
        stopRun()
        transcript.removeUser(note.itemID)
        val replacement = draft.trim()
        draft = ""
        startRun(if (replacement.isEmpty()) note.text else replacement, emptyList())
    }

    /** A coding agent has no way to read a note mid-turn: stop it, then send the message as the next turn. */
    private suspend fun interruptWith(text: String) {
        draft = ""
        stopRun()
        startRun(text, emptyList())
    }

    fun stop() {
        scope.launch { stopRun() }
    }

    private suspend fun stopRun() {
        if (!isRunning || stopping) return
        stopping = true
        endRunNotification(RunNotifier.Phase.Stopped)
        settings.play(SettingsModel.Sound.Stop)
        lastSteer = null
        steerExpiry?.cancel()
        val job = runJob
        job?.cancel()
        remoteTask?.cancel()
        try {
            client.interrupt(threadID)
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            error = BridgeFailure.friendly(e, client.host)
        }
        job?.join()
        if (remoteRunning) {
            updateWorkingSubagents(emptyList())
            remoteRunning = false
            transcript.endRun(now())
            finishedRuns += 1
        }
        stopping = false
    }

    fun dispose() {
        if (RunNotifier.state.value?.threadId == threadID && RunNotifier.state.value?.terminal == false) {
            endRunNotification(RunNotifier.Phase.Stopped)
        }
        pendingOpen = null
        remoteTask?.cancel()
        runJob?.cancel()
        steerExpiry?.cancel()
        monitor.dispose()
        uploadJobs.values.forEach { it.cancel() }
        uploadJobs.clear()
    }

    fun applyRenamedTitle(sessionId: String, newTitle: String) {
        if (selection == "session:$sessionId") title = newTitle
    }

    suspend fun updateTitle(from: List<SessionSummary>) {
        val thread = threadID
        if (storedSessionID == null && selection == null && exists) {
            val result = runCatching { client.threads() }.getOrNull()
            if (threadID != thread) return
            storedSessionID = result?.threads?.firstOrNull { it.threadId == thread }?.sessionId
        }
        if (threadID != thread) return
        val sid = storedSessionID ?: return
        val found = from.firstOrNull { it.id == sid }?.title
        if (!found.isNullOrEmpty()) {
            title = found
            RunNotifier.attachSelection("session:$sid")
            if (RunNotifier.state.value?.threadId == threadID) RunNotifier.rename(found)
        }
    }

    fun respond(prompt: Prompt, value: String) {
        val answer = value.trim()
        if (answer.isEmpty() || !prompt.isOpen || prompt.promptId in responding) return
        promptErrors = promptErrors - prompt.promptId
        responding = responding + prompt.promptId
        settings.hapticFeedback()
        scope.launch {
            try {
                client.respond(threadID, prompt, answer)
                val status: String = if (prompt.kind == Prompt.Kind.Approval) {
                    val label = prompt.choices.firstOrNull { it.value == answer }?.label?.lowercase() ?: answer
                    if (answer == "deny") "denied" else "approved — $label"
                } else {
                    "answered — $answer"
                }
                transcript.settlePrompt(prompt.promptId, status)
                updateRunNotification(RunNotifier.Phase.Thinking)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                val message = BridgeFailure.friendly(e, client.host)
                if (message.contains("stale", ignoreCase = true) || message.contains("expired", ignoreCase = true)) {
                    transcript.settlePrompt(prompt.promptId, "This request has expired.")
                    updateRunNotification(RunNotifier.Phase.Thinking)
                } else {
                    promptErrors = promptErrors + (prompt.promptId to message)
                }
            } finally {
                responding = responding - prompt.promptId
            }
        }
    }

    suspend fun loadCurrentModel() {
        if (modelName != null || exists) return
        val thread = threadID
        val response: ModelOptionsResponse? = runCatching {
            client.rpc<ModelOptionsResponse>("model.options", emptyMap())
        }.getOrNull()
        if (threadID != thread || modelName != null) return
        modelName = response?.model
    }

    fun loadModels(refresh: Boolean = false) {
        if (loadingModels) return
        loadingModels = true
        fusionStatusLoaded = false
        scope.launch {
            try {
                val response: ModelOptionsResponse? = if (exists) {
                    client.models(threadID, refresh)
                } else {
                    client.rpc(
                        "model.options",
                        if (refresh) mapOf("refresh" to jsonBool(true)) else emptyMap(),
                        timeoutMs = if (refresh) 180_000 else null,
                    )
                }
                modelProviders = response?.providers.orEmpty()
                if (modelName == null) modelName = response?.model
                if (agentName == null) {
                    val fusion = runCatching { client.fusionStatus() }.getOrNull()
                    fusionDefaults = fusion?.defaults
                    fusionKeyAvailable = fusion?.available == true
                    fusionStatusLoaded = fusion != null
                }
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = BridgeFailure.friendly(e, client.host)
            } finally {
                loadingModels = false
            }
        }
    }

    /** Refresh this chat's runtime: MCP tools, the system prompt, or both. The
     *  first call may come back consent-required; the caller confirms and repeats. */
    suspend fun refreshRuntime(mode: String, confirm: Boolean): app.frange.kit.RefreshRuntimeResponse =
        client.refreshRuntime(threadID, mode, confirm)

    /** Pick a model and, in the same mutation, the thinking level it should run at. */
    fun selectModel(model: String, provider: String?, reasoning: String? = null) {
        if (isRunning || completing) return
        completing = true
        scope.launch {
            try {
                val result = client.setModel(threadID, model, provider, reasoning)
                modelName = result?.info?.get("model")?.str ?: model
                result?.info?.get("reasoning_effort")?.str?.let { reasoningEffort = it }
                fusionRoutingActive = false
                fusionActive = false
                fusionRouteStatus = null
                exists = true
                showModels = false
                settings.play(SettingsModel.Sound.Model)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = BridgeFailure.friendly(e, client.host)
            } finally {
                completing = false
            }
        }
    }

    /** Change only the thinking level; null hands it back to the profile's own level. */
    fun setReasoning(effort: String?) {
        if (isRunning || completing) return
        if (effort == reasoningEffort) return
        completing = true
        scope.launch {
            try {
                val result = client.setReasoning(threadID, effort)
                reasoningEffort = result?.info?.get("reasoning_effort")?.str ?: effort
                settings.play(SettingsModel.Sound.Model)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = BridgeFailure.friendly(e, client.host)
            } finally {
                completing = false
            }
        }
    }

    fun enableFusion(leadModel: String, leadProvider: String, sidekickModel: String, sidekickProvider: String) {
        if (isRunning || completing) return
        completing = true
        scope.launch {
            try {
                client.enableFusion(threadID, leadModel, leadProvider, sidekickModel, sidekickProvider)
                modelName = leadModel
                fusionRoutingActive = true
                fusionActive = true
                fusionRouteStatus = null
                exists = true
                showModels = false
                error = null
                settings.play(SettingsModel.Sound.Model)
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = BridgeFailure.friendly(e, client.host)
            } finally { completing = false }
        }
    }

    fun completeSlash(text: String) {
        suggestions = emptyList()
        if (!text.startsWith("/") || text.contains("\n") || isRunning) return
        scope.launch {
            try {
                delay(140)
                val result: SlashCompletions? = client.rpc(
                    "complete.slash",
                    mapOf("text" to jsonString(text)),
                    threadId = if (exists && agentName == null) threadID else null,
                )
                if (draft != text) return@launch
                suggestions = result?.items.orEmpty().filter { !it.text.isNullOrEmpty() }.take(6)
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
            }
        }
    }

    fun applySuggestion(item: SlashCompletions.Item) {
        val completion = item.text ?: return
        val prefix = draft.lastIndexOf(' ').takeIf { it >= 0 }?.let { draft.substring(0, it + 1) } ?: ""
        val next = prefix + completion
        draft = if (next.endsWith(" ")) next else "$next "
        suggestions = emptyList()
    }

    private suspend fun slash(text: String) {
        val name = text.drop(1).split(Regex("\\s+")).firstOrNull()?.lowercase()
        if (name == "new" || name == "clear") {
            newChat()
            return
        }
        transcript.appendUser(text)
        if (name == "model" && !text.any { it.isWhitespace() }) {
            showModels = true
            return
        }
        if (agentName != null) {
            transcript.appendNote("Hermes slash commands are unavailable for coding agents.", isError = true)
            return
        }
        completing = true
        try {
            val result: SlashResult? = client.rpc(
                "slash.exec",
                mapOf("command" to jsonString(text)),
                threadId = threadID,
            )
            exists = true
            if (result?.type == "skill" && !result.message.isNullOrEmpty()) {
                startRun(result.message, emptyList())
            } else {
                val output = listOfNotNull(result?.output, result?.message, result?.notice, result?.warning, result?.display)
                    .firstOrNull { it.trim().isNotEmpty() }
                transcript.appendNote(output ?: "$text ran.")
            }
        } catch (e: CancellationException) {
            throw e
        } catch (e: Exception) {
            transcript.appendNote(BridgeFailure.friendly(e, client.host), isError = true)
        } finally {
            completing = false
        }
    }

    private fun now() = System.currentTimeMillis() / 1000.0
}
