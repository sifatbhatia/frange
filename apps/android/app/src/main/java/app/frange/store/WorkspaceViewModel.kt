package app.frange.store

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import app.frange.bridge.BridgeClient
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch
import androidx.compose.runtime.snapshotFlow

class WorkspaceViewModel(client: BridgeClient, settings: SettingsModel) : ViewModel() {
    val sidebar = SidebarModel(client, viewModelScope)
    val chat = ChatModel(client, settings, viewModelScope)

    init {
        sidebar.initialLoad()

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
