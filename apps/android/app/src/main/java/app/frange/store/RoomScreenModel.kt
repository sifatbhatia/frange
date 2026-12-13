package app.frange.store

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.frange.bridge.BridgeFailure
import app.frange.bridge.RoomsApi
import app.frange.kit.BridgeJson
import app.frange.kit.Prompt
import app.frange.kit.RoomContinueDiscussion
import app.frange.kit.RoomCadenceQueue
import app.frange.kit.RoomContext
import app.frange.kit.RoomDriverStatus
import app.frange.kit.RoomOpenResponse
import app.frange.kit.RoomPaging
import app.frange.kit.RoomPresenceEntry
import app.frange.kit.RoomRetry
import app.frange.kit.RoomSpeaker
import app.frange.kit.RoomSummary
import app.frange.kit.RoomTranscriptRow
import app.frange.kit.RoomTypingIndicator
import app.frange.kit.get
import app.frange.kit.num
import app.frange.kit.obj
import app.frange.kit.str
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.json.JsonObject

/** One room approval row decoded back into the fields /api/rooms/control action=approve needs. */
data class RoomApproval(
    val prompt: Prompt,
    val memberId: String,
    val taskId: String,
    val requestId: String,
    val generation: Int,
    val speaker: RoomSpeaker?,
) {
    companion object {
        fun parse(row: RoomTranscriptRow): RoomApproval? {
            val call = row.toolCalls.orEmpty().firstOrNull { it.function?.name == "hermes_prompt_approval" } ?: return null
            val arguments = call.function?.arguments ?: return null
            val json = try {
                BridgeJson.parseToJsonElement(arguments).obj
            } catch (_: Exception) {
                null
            } ?: return null
            val prompt = Prompt.parse(Prompt.Kind.Approval, arguments) ?: return null
            val memberId = json["member_id"].str ?: row.speaker?.memberId ?: return null
            val taskId = json["task_id"].str ?: row.taskId ?: return null
            val requestId = json["request_id"].str ?: json["promptId"].str ?: prompt.promptId
            val generation = json["execution_generation"].num?.toInt() ?: prompt.generation ?: return null
            if (requestId.isEmpty() || generation <= 0) return null
            return RoomApproval(prompt, memberId, taskId, requestId, generation, row.speaker)
        }
    }
}

/**
 * Screen state for one room. Rows from the immutable event log are merged by their stable
 * projection id; approval rows are a projection of current driver state and are replaced wholesale.
 */
data class PendingRoomAttachment(
    val id: String = UUID.randomUUID().toString(),
    val name: String,
    val mime: String,
    val dataBase64: String,
    val sizeLabel: String,
)

class RoomScreenModel(
    private val api: RoomsApi,
    initialRoom: RoomSummary,
    private val scope: CoroutineScope,
    private val settings: SettingsModel? = null,
    reducedMotion: Boolean = false,
) {
    val roomId: String = initialRoom.stableId

    var room by mutableStateOf(initialRoom)
        private set
    var context by mutableStateOf<RoomContext?>(null)
        private set
    var driver by mutableStateOf<RoomDriverStatus?>(null)
        private set
    var rows by mutableStateOf<List<RoomTranscriptRow>>(emptyList())
        private set
    var presence by mutableStateOf<List<RoomPresenceEntry>>(emptyList())
        private set
    var typingIndicators by mutableStateOf<List<RoomTypingIndicator>>(emptyList())
        private set
    var pendingActions by mutableStateOf<List<JsonObject>>(emptyList())
        private set
    var paging by mutableStateOf<RoomPaging?>(null)
        private set
    var opening by mutableStateOf(false)
        private set
    var loadingOlder by mutableStateOf(false)
        private set
    var hasOlder by mutableStateOf(false)
        private set
    var sending by mutableStateOf(false)
        private set
    var stopping by mutableStateOf(false)
        private set
    var retryingTasks by mutableStateOf<Set<String>>(emptySet())
        private set
    var continuingDiscussions by mutableStateOf<Set<String>>(emptySet())
        private set
    var continuedDiscussions by mutableStateOf<Set<String>>(emptySet())
        private set
    var respondingApprovals by mutableStateOf<Set<String>>(emptySet())
        private set
    var approvalAnswers by mutableStateOf<Map<String, String>>(emptyMap())
        private set
    var approvalErrors by mutableStateOf<Map<String, String>>(emptyMap())
        private set
    var changeEvents by mutableStateOf(false)
        private set
    var draft by mutableStateOf("")
    var pendingAttachments by mutableStateOf<List<PendingRoomAttachment>>(emptyList())
        private set

    fun addAttachment(name: String, mime: String, bytes: ByteArray) {
        if (bytes.isEmpty()) return
        if (bytes.size > 15 * 1024 * 1024) {
            error = "$name is over 15 MB."
            return
        }
        val label = when {
            bytes.size < 1024 -> "${bytes.size} B"
            bytes.size < 1024 * 1024 -> "${bytes.size / 1024} KB"
            else -> String.format("%.1f MB", bytes.size / (1024.0 * 1024.0))
        }
        val b64 = android.util.Base64.encodeToString(bytes, android.util.Base64.NO_WRAP)
        pendingAttachments = pendingAttachments + PendingRoomAttachment(
            name = name,
            mime = mime.ifBlank { "application/octet-stream" },
            dataBase64 = b64,
            sizeLabel = label,
        )
    }

    fun removeAttachment(id: String) {
        pendingAttachments = pendingAttachments.filterNot { it.id == id }
    }
    var error by mutableStateOf<String?>(null)

    val running: Boolean
        get() = room.state == "running" || room.state == "blocked" || presence.isNotEmpty()

    val memberCount: Int
        get() = room.members?.size ?: room.memberCount

    private var started = false
    private var opened = false
    private var cursorSeq = 0L
    private var oldestEventSeq: Long? = null
    private var actionsFingerprint = ""
    private var logRows = linkedMapOf<String, RoomTranscriptRow>()
    private var approvalRows = listOf<RoomTranscriptRow>()
    private val jobs = mutableListOf<Job>()
    private val refreshMutex = Mutex()
    private val cadence = RoomCadenceQueue(reducedMotion)
    private var revealJob: Job? = null

    fun start() {
        if (started || roomId.isEmpty()) return
        started = true
        jobs += scope.launch { openInitial() }
        jobs += scope.launch { pollLoop() }
        jobs += scope.launch { eventLoop() }
    }

    fun close() {
        revealJob?.cancel()
        revealJob = null
        jobs.forEach { it.cancel() }
        jobs.clear()
        // Allow start() to run again on the same instance (Windows RoomViewModel.Close parity).
        started = false
    }

    private suspend fun openInitial() {
        opening = true
        try {
            val response = api.open(roomId, limit = 100)
            applyMeta(response)
            replaceRows(response.rows.orEmpty())
            cursorSeq = response.paging?.cursor ?: response.paging?.latestSeq ?: response.room?.latestSeq ?: 0L
            oldestEventSeq = response.paging?.oldestSeq
            hasOlder = response.paging?.hasOlder == true
            actionsFingerprint = fingerprint(response.pendingActions)
            opened = true
            error = null
        } catch (exception: CancellationException) {
            throw exception
        } catch (exception: Exception) {
            error = BridgeFailure.friendly(exception, api.host)
        } finally {
            opening = false
        }
    }

    private suspend fun pollLoop() {
        var idleTicks = 0
        while (scope.isActive) {
            delay(3000)
            if (!opened) {
                // The first open can race a bridge/gateway reconnect. Keep retrying quietly;
                // the same mutex-free opening flag prevents overlapping initial reads.
                if (!opening) openInitial()
                continue
            }
            val active = running || pendingActions.isNotEmpty()
            idleTicks = if (active) 0 else idleTicks + 1
            // Active rooms are polled every tick. Idle rooms keep a slower backstop in case the
            // invalidation stream is down (or the gateway does not emit groups.changed).
            val idleDue = idleTicks >= if (changeEvents) 5 else 3
            if (active || idleDue) {
                if (idleDue) idleTicks = 0
                refreshNow()
            }
        }
    }

    private suspend fun eventLoop() {
        while (scope.isActive) {
            try {
                api.events { change ->
                    val ids = change.roomIds
                    if (ids == null || ids.contains(roomId)) refreshNow(forceRows = true)
                }
                delay(1500)
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                // A bridge without a stream-capable gateway connection answers 4xx; retrying that
                // forever would only leak sockets. Transport failures get the quiet backoff below.
                if ((exception as? BridgeFailure.BadStatus)?.status in 400..499) return
                delay(2000)
            }
        }
    }

    private fun fingerprint(actions: List<JsonObject>?): String =
        actions.orEmpty().joinToString("|") { it.toString() }

    private fun applyMeta(response: RoomOpenResponse) {
        response.room?.let { room = it }
        response.context?.let { context = it }
        response.driver?.let { driver = it }
        response.changeEvents?.let { changeEvents = it }
        response.paging?.let { paging = it }
        response.presence?.let { presence = it }
        response.pendingActions?.let { pendingActions = it }
        typingIndicators = cadence.typingIndicators(presence)
    }

    private fun approval(row: RoomTranscriptRow): Boolean =
        row.id?.startsWith("approval-") == true ||
            row.toolCalls.orEmpty().any { it.function?.name == "hermes_prompt_approval" }

    private fun rowKey(row: RoomTranscriptRow, index: Int): String =
        row.id ?: row.eventId ?: "seq-${row.seq ?: -1L}-$index"

    private fun publishRows() {
        rows = logRows.entries.filterNot { cadence.isHidden(it.key) }.map { it.value } + approvalRows
        typingIndicators = cadence.typingIndicators(presence)
    }

    private fun scheduleRevealIfNeeded() {
        if (!cadence.hasPending || revealJob?.isActive == true) return
        revealJob = scope.launch {
            while (cadence.hasPending && isActive) {
                val wait = cadence.nextDelayMs()
                if (wait > 0) delay(wait)
                cadence.revealNext()
                publishRows()
            }
        }
    }

    private fun replaceRows(incoming: List<RoomTranscriptRow>) {
        val next = linkedMapOf<String, RoomTranscriptRow>()
        incoming.filterNot(::approval).forEachIndexed { index, row -> next[rowKey(row, index)] = row }
        logRows = next
        approvalRows = incoming.filter(::approval)
        cadence.markInitialOpen(next.entries.map { it.key to it.value })
        publishRows()
    }

    private fun mergeRows(incoming: List<RoomTranscriptRow>) {
        val added = mutableListOf<Pair<String, RoomTranscriptRow>>()
        incoming.filterNot(::approval).forEachIndexed { index, row ->
            val key = rowKey(row, index)
            logRows[key] = row
            added.add(key to row)
        }
        approvalRows = incoming.filter(::approval)
        cadence.ingestLive(added)
        publishRows()
        scheduleRevealIfNeeded()
    }

    private fun prependRows(incoming: List<RoomTranscriptRow>) {
        val older = linkedMapOf<String, RoomTranscriptRow>()
        incoming.filterNot(::approval).forEachIndexed { index, row -> older[rowKey(row, index)] = row }
        cadence.ingestHistory(older.entries.map { it.key to it.value })
        for ((key, row) in logRows) older.putIfAbsent(key, row)
        logRows = older
        publishRows()
    }

    /** Status first; rows only when the log sequence or the pending-action projection moved. */
    private suspend fun refreshLocked(forceRows: Boolean) {
        val status = api.open(roomId, statusOnly = true)
        applyMeta(status)
        val remoteLatest = status.paging?.latestSeq
            ?: status.room?.latestSeq
            ?: room.latestSeq
            ?: cursorSeq
        val statusFingerprint = fingerprint(status.pendingActions)
        var needRows = forceRows || remoteLatest > cursorSeq || statusFingerprint != actionsFingerprint
        var newestFingerprint = statusFingerprint
        var attempts = 0
        while (needRows && attempts < 10) {
            attempts += 1
            val delta = api.open(roomId, sinceSeq = cursorSeq, limit = 100)
            applyMeta(delta)
            mergeRows(delta.rows.orEmpty())
            cursorSeq = maxOf(cursorSeq, delta.paging?.cursor ?: cursorSeq)
            newestFingerprint = fingerprint(delta.pendingActions)
            needRows = delta.paging?.hasMore == true
        }
        actionsFingerprint = newestFingerprint
    }

    private suspend fun refreshNow(forceRows: Boolean = false) {
        refreshMutex.withLock {
            try {
                refreshLocked(forceRows)
                error = null
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                error = BridgeFailure.friendly(exception, api.host)
            }
        }
    }

    fun refresh() {
        scope.launch { refreshNow(forceRows = true) }
    }

    fun loadOlder() {
        if (loadingOlder || opening || !hasOlder) return
        val before = oldestEventSeq ?: logRows.values.mapNotNull { it.seq }.minOrNull() ?: return
        if (before <= 1) {
            hasOlder = false
            return
        }
        loadingOlder = true
        scope.launch {
            try {
                val response = api.open(roomId, beforeSeq = before, limit = 50)
                prependRows(response.rows.orEmpty())
                oldestEventSeq = response.paging?.oldestSeq
                hasOlder = response.paging?.hasOlder == true
                error = null
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                error = BridgeFailure.friendly(exception, api.host)
            } finally {
                loadingOlder = false
            }
        }
    }

    fun send() {
        val text = draft.trim()
        val pending = pendingAttachments
        if (sending || opening || (text.isEmpty() && pending.isEmpty()) || room.state == "disbanded") return
        sending = true
        error = null
        draft = ""
        pendingAttachments = emptyList()
        settings?.play(SettingsModel.Sound.Send)
        settings?.hapticFeedback()
        scope.launch {
            try {
                val payloadAttachments = pending.map { item ->
                    kotlinx.serialization.json.buildJsonObject {
                        put("name", kotlinx.serialization.json.JsonPrimitive(item.name))
                        put("mime", kotlinx.serialization.json.JsonPrimitive(item.mime))
                        put("dataBase64", kotlinx.serialization.json.JsonPrimitive(item.dataBase64))
                    }
                }
                api.send(roomId, text, UUID.randomUUID().toString(), payloadAttachments)
                refreshNow(forceRows = true)
            } catch (exception: RoomsApi.NotAdmitted) {
                // admitted:false is the only safe failure to hand back: nothing entered the log.
                val returned = exception.text ?: text
                draft = if (draft.isBlank()) returned else returned + "\n" + draft
                pendingAttachments = pending + pendingAttachments
                error = exception.message
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                // After commit a failed preparation still means the user message is in the room.
                // Only admitted:false above may restore the text.
                error = BridgeFailure.friendly(exception, api.host)
            } finally {
                sending = false
            }
        }
    }

    fun setRouting(routing: String, leadMemberId: String? = null) {
        scope.launch {
            try {
                api.updateContext(
                    roomId = roomId,
                    purpose = context?.purpose.orEmpty(),
                    notes = context?.notes.orEmpty(),
                    routing = routing,
                    leadMemberId = leadMemberId,
                )
                refreshNow(forceRows = true)
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                error = BridgeFailure.friendly(exception, api.host)
            }
        }
    }

    fun stop() {
        if (stopping) return
        stopping = true
        settings?.play(SettingsModel.Sound.Stop)
        scope.launch {
            try {
                api.stop(roomId)
                refreshNow(forceRows = true)
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                error = BridgeFailure.friendly(exception, api.host)
            } finally {
                stopping = false
            }
        }
    }

    fun retry(retry: RoomRetry) {
        val taskId = retry.taskId ?: return
        if (taskId in retryingTasks) return
        retryingTasks = retryingTasks + taskId
        scope.launch {
            try {
                api.retry(roomId, taskId, retry.memberId)
                refreshNow(forceRows = true)
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                error = BridgeFailure.friendly(exception, api.host)
            } finally {
                retryingTasks = retryingTasks - taskId
            }
        }
    }

    fun continueDiscussion(target: RoomContinueDiscussion) {
        val id = target.discussionEventId ?: return
        if (id in continuingDiscussions) return
        continuingDiscussions = continuingDiscussions + id
        scope.launch {
            try {
                api.continueDiscussion(roomId, id)
                continuedDiscussions = continuedDiscussions + id
                refreshNow(forceRows = true)
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                error = BridgeFailure.friendly(exception, api.host)
            } finally {
                continuingDiscussions = continuingDiscussions - id
            }
        }
    }

    fun approve(approval: RoomApproval, choice: String) {
        val promptId = approval.prompt.promptId
        if (promptId in respondingApprovals || approvalAnswers.containsKey(promptId)) return
        respondingApprovals = respondingApprovals + promptId
        approvalErrors = approvalErrors - promptId
        settings?.hapticFeedback()
        scope.launch {
            try {
                api.approve(
                    roomId,
                    memberId = approval.memberId,
                    taskId = approval.taskId,
                    requestId = approval.requestId,
                    executionGeneration = approval.generation,
                    choice = choice,
                )
                val label = approval.prompt.choices.firstOrNull { it.value == choice }?.label?.lowercase() ?: choice
                approvalAnswers = approvalAnswers + (promptId to if (choice == "deny") "denied" else "approved — $label")
                refreshNow(forceRows = true)
            } catch (exception: CancellationException) {
                throw exception
            } catch (exception: Exception) {
                val message = BridgeFailure.friendly(exception, api.host)
                if (message.contains("stale", ignoreCase = true) ||
                    message.contains("expired", ignoreCase = true) ||
                    message.contains("no longer pending", ignoreCase = true)
                ) {
                    approvalAnswers = approvalAnswers + (promptId to "This request has expired.")
                } else {
                    approvalErrors = approvalErrors + (promptId to message)
                }
            } finally {
                respondingApprovals = respondingApprovals - promptId
            }
        }
    }
}
