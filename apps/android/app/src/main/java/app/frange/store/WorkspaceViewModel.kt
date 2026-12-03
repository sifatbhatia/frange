package app.frange.store

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.frange.bridge.BridgeClient
import app.frange.kit.RunNotifier
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import androidx.compose.runtime.snapshotFlow

class WorkspaceViewModel(val client: BridgeClient, settings: SettingsModel) : ViewModel() {
    val sidebar = SidebarModel(client, viewModelScope)
    val chat = ChatModel(client, settings, viewModelScope)

    init {
        sidebar.initialLoad()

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

    override fun onCleared() {
        chat.dispose()
    }
}
