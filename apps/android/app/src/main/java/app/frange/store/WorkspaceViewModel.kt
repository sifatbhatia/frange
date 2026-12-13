package app.frange.store

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.frange.bridge.BridgeClient
import app.frange.kit.RunNotifier
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import androidx.compose.runtime.snapshotFlow

class WorkspaceViewModel(val client: BridgeClient, settings: SettingsModel) : ViewModel() {
    val sidebar = SidebarModel(client, viewModelScope)
    val chat = ChatModel(client, settings, viewModelScope)

    // Single sync owner (I4): the push stream and the quiet backstop are scheduled here,
    // once, for both shells — the classic sidebar and the experimental Chats tab only render.
    private var syncJob: Job? = null
    private var sseDown = true

    init {
        sidebar.initialLoad()
        startSync()

        viewModelScope.launch {
            RunNotifier.openRequest.collect { request ->
                if (request == null) return@collect
                RunNotifier.consumeOpenRequest(request)
                if (request.threadId == chat.threadID) return@collect
                when {
                    request.selection?.startsWith("session:") == true ->
                        chat.open(ChatModel.Destination.Session(request.selection.removePrefix("session:"), request.title))
                    request.selection?.startsWith("agentThread:") == true ->
                        chat.open(ChatModel.Destination.AgentThreadDest(request.selection.removePrefix("agentThread:"), request.title, null))
                    request.selection?.startsWith("bot:") == true ->
                        chat.open(ChatModel.Destination.Bot(request.selection.removePrefix("bot:"), request.title))
                }
            }
        }

        viewModelScope.launch {
            snapshotFlow { chat.threadID }.collectLatest { chat.loadCurrentModel() }
        }

        viewModelScope.launch {
            snapshotFlow { chat.agentThreadsVersion }.collectLatest { version ->
                if (version > 0) sidebar.refreshAgentThreads()
            }
        }

        viewModelScope.launch {
            snapshotFlow { chat.finishedRuns }.collectLatest { count ->
                if (count == 0) return@collectLatest
                delay(2500)
                sidebar.searchSessions(debounce = false)
                chat.updateTitle(sidebar.sessions)
                sidebar.refreshAgentThreads()
                delay(2500)
                sidebar.searchSessions(debounce = false)
                chat.updateTitle(sidebar.sessions)
            }
        }
    }

    /** Foreground signal from the shell: drives the health monitor and the sync loops together. */
    fun setForeground(foreground: Boolean) {
        chat.setForeground(foreground)
        if (foreground) startSync() else stopSync()
    }

    private fun startSync() {
        if (syncJob?.isActive == true) return
        sseDown = true
        syncJob = viewModelScope.launch {
            if (sidebar.bots.isEmpty()) sidebar.refreshCatalogue()
            if (sidebar.sessions.isEmpty()) sidebar.searchSessions(debounce = false)
            // Push-first sync via `/api/frange/events` with a quiet 60s backstop.
            launch {
                var backoffMs = 2_000L
                while (isActive) {
                    runCatching {
                        sidebar.streamPushEvents { kind ->
                            sseDown = false
                            backoffMs = 2_000L
                            when (kind) {
                                "sessions" -> launch {
                                    sidebar.searchSessions(debounce = false)
                                    chat.updateTitle(sidebar.sessions)
                                }
                                "bots" -> launch { sidebar.refreshCatalogue() }
                                "presence" -> launch { sidebar.refreshBotPresence(force = true) }
                            }
                        }
                    }.onFailure { sseDown = true }
                    sseDown = true
                    delay(backoffMs)
                    backoffMs = (backoffMs * 2).coerceAtMost(30_000L)
                }
            }
            while (isActive) {
                delay(60_000)
                // The backstop only polls while the push stream is down.
                if (sseDown) {
                    coroutineScope {
                        launch { sidebar.refreshCatalogue() }
                        launch { sidebar.searchSessions(debounce = false) }
                    }
                }
            }
        }
    }

    private fun stopSync() {
        syncJob?.cancel()
        syncJob = null
    }

    override fun onCleared() {
        stopSync()
        chat.dispose()
    }
}
