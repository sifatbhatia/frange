package app.frange.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import app.frange.bridge.RoomsApi
import app.frange.kit.RoomSummary
import app.frange.store.ChatModel
import app.frange.store.PairingModel
import app.frange.store.SettingsModel
import app.frange.store.WorkspaceViewModel
import kotlinx.coroutines.flow.first
import org.json.JSONObject

@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun WorkspaceSurface(page: Boolean, dismiss: () -> Unit, content: @Composable () -> Unit) {
    if (page) {
        Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding().imePadding()) {
            InterfrangeAction(onClick = dismiss, modifier = Modifier.padding(start = 16.dp, top = 6.dp)) {
                Text("‹  Back", style = Theme.body.copy(color = Theme.accent), modifier = Modifier.padding(vertical = 10.dp))
            }
            Box(Modifier.fillMaxWidth().weight(1f)) { content() }
        }
    } else {
        ModalBottomSheet(onDismissRequest = dismiss, containerColor = Theme.canvas, contentColor = Theme.text,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) { content() }
    }
}

/** Route to the same Android feature owners as the stable app, not a second set of APIs. */
@Composable
fun LynxWorkspace(
    route: String,
    destination: String,
    draft: String,
    workspace: WorkspaceViewModel,
    settings: SettingsModel,
    pairing: PairingModel,
    onChatReady: (ChatModel) -> Unit,
    close: () -> Unit,
) {
    BackHandler { close() }
    val client = workspace.client
    when (route) {
        "automation" -> AutomationScreen(client, close)
        "providers" -> ProvidersSheet(client, close, page = true)
        "settings" -> SettingsSheet(client, settings, close, pairing::disconnect, pairing::changeAddress, page = true)
        "rooms" -> {
            val rooms = remember(client) { RoomsApi.fromConfiguredBridge(pairing::disconnect) }
            var selected by remember { mutableStateOf<RoomSummary?>(null) }
            var showSettings by remember { mutableStateOf(false) }
            val room = selected
            if (rooms == null || room == null) {
                Column(Modifier.fillMaxSize().statusBarsPadding().navigationBarsPadding()
                    .verticalScroll(rememberScrollState()).padding(20.dp)) {
                    InterfrangeAction(onClick = close) { Text("Back", style = Theme.body) }
                    if (rooms != null) RoomsListSection(rooms, null) { selected = it }
                    else Text("Rooms unavailable", style = Theme.body)
                }
            } else {
                BackHandler { selected = null }
                RoomViewScreen(rooms, room, settings, true, { selected = null }, { showSettings = true })
            }
            if (showSettings) SettingsSheet(client, settings, { showSettings = false }, pairing::disconnect, pairing::changeAddress)
        }
        else -> {
            val chat = workspace.chat
            var ready by remember(workspace) { mutableStateOf(false) }
            LaunchedEffect(workspace) {
                val item = JSONObject(destination)
                val id = item.getString("id")
                val title = item.optString("title").ifBlank { "Interfrange" }
                when (item.getString("kind")) {
                    "new" -> chat.adoptDraft(id)
                    "bot" -> chat.open(ChatModel.Destination.Bot(id, title))
                    "agent" -> chat.open(ChatModel.Destination.AgentThreadDest(id, title, item.optString("recipient")))
                    else -> chat.open(ChatModel.Destination.Session(id, title))
                }
                snapshotFlow { chat.opening }.first { !it }
                if (chat.error == null) {
                    chat.draft = draft
                    onChatReady(chat)
                    if (route == "models") chat.showModels = true
                    ready = true
                }
            }
            if (ready) {
                if (route == "models") {
                    if (chat.showModels) ModelPickerSheet(chat, page = true)
                    else LaunchedEffect(Unit) { close() }
                } else {
                    WorkspaceView(workspace, settings, pairing::disconnect, changeAddress = pairing::changeAddress,
                        closeManagement = close.takeIf { route == "manage" },
                        attachmentRequest = route.takeIf { it == "photos" || it == "files" })
                }
            } else {
                Column(Modifier.statusBarsPadding().padding(20.dp)) {
                    InterfrangeAction(onClick = close) { Text("Back", style = Theme.body) }
                    Text(chat.error ?: "Opening conversation…", style = Theme.body)
                }
            }
        }
    }
}
