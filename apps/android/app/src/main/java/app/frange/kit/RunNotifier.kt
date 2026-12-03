package app.frange.kit

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

/**
 * Process-wide state for the run currently owned by ChatModel. Kept free of
 * Android types so the event-to-phase mapping and update deduplication are
 * directly unit-testable.
 */
object RunNotifier {
    enum class Phase {
        Thinking,
        Replying,
        Tool,
        Approval,
        Question,
        Done,
        Failed,
        Stopped,
    }

    data class RunState(
        val threadId: String,
        val title: String,
        val selection: String?,
        val phase: Phase,
        val detail: String? = null,
        val startedAt: Long,
        val endedAt: Long? = null,
        val replyPreview: String? = null,
    ) {
        val terminal: Boolean
            get() = phase == Phase.Done || phase == Phase.Failed || phase == Phase.Stopped

        val phaseText: String
            get() = when (phase) {
                Phase.Thinking -> "Thinking"
                Phase.Replying -> "Replying"
                Phase.Tool -> "Running ${detail ?: "a tool"}"
                Phase.Approval -> "Needs your approval"
                Phase.Question -> "Has a question"
                Phase.Done -> "Done"
                Phase.Failed -> detail?.let { "Error — $it" } ?: "Error"
                Phase.Stopped -> "Stopped"
            }
    }

    data class OpenRequest(
        val threadId: String,
        val selection: String?,
        val title: String,
    )

    private val _state = MutableStateFlow<RunState?>(null)
    val state: StateFlow<RunState?> = _state.asStateFlow()

    private val _openRequest = MutableStateFlow<OpenRequest?>(null)
    val openRequest: StateFlow<OpenRequest?> = _openRequest.asStateFlow()

    /** Set by ChatModel while it owns the run; invoked by the notification Stop action. */
    @Volatile
    var stopHandler: ((String) -> Unit)? = null

    /** Updated by the activity lifecycle so finished notifications stay off-screen while visible. */
    @Volatile
    var appInForeground: Boolean = true

    fun begin(threadId: String, title: String, selection: String?, startedAt: Long = System.currentTimeMillis()) {
        _state.value = RunState(
            threadId = threadId,
            title = title,
            selection = selection,
            phase = Phase.Thinking,
            startedAt = startedAt,
        )
    }

    fun update(
        phase: Phase,
        detail: String? = null,
        title: String? = null,
        selection: String? = null,
    ) {
        val current = _state.value ?: return
        val next = current.copy(
            phase = phase,
            detail = detail,
            title = title ?: current.title,
            selection = selection ?: current.selection,
        )
        if (next != current) _state.value = next
    }

    fun rename(title: String) {
        if (title.isEmpty()) return
        val current = _state.value ?: return
        if (current.title != title) _state.value = current.copy(title = title)
    }

    fun attachSelection(selection: String) {
        val current = _state.value ?: return
        if (current.selection != selection) _state.value = current.copy(selection = selection)
    }

    fun end(phase: Phase, detail: String? = null, replyPreview: String? = null) {
        val current = _state.value ?: return
        val next = current.copy(
            phase = phase,
            detail = detail,
            endedAt = System.currentTimeMillis(),
            replyPreview = replyPreview,
        )
        if (next != current) _state.value = next
        stopHandler = null
    }

    fun clear() {
        _state.value = null
        stopHandler = null
    }

    fun requestStop() {
        val id = _state.value?.threadId ?: return
        stopHandler?.invoke(id)
    }

    fun requestOpen(threadId: String, selection: String?, title: String) {
        _openRequest.value = OpenRequest(threadId, selection, title)
    }

    fun consumeOpenRequest(request: OpenRequest) {
        _openRequest.compareAndSet(request, null)
    }
}
