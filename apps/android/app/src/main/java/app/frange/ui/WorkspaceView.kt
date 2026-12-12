@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class, androidx.compose.foundation.ExperimentalFoundationApi::class)

package app.frange.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.ModalDrawerSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.bridge.RoomsApi
import app.frange.kit.BotDetailParser
import app.frange.kit.BotPresenceState
import app.frange.kit.BotSummary
import app.frange.kit.ModelNames
import app.frange.kit.RoomSummary
import app.frange.kit.SessionSummary
import app.frange.mobile.R
import app.frange.store.BotDetailModel
import app.frange.store.ChatModel
import app.frange.store.SettingsModel
import app.frange.store.SidebarModel
import app.frange.store.WorkspaceViewModel
import java.util.Calendar
import kotlinx.coroutines.launch

/** True inside the experimental shell's drawer: rows/controls use Material 3 styling. */
private val LocalMaterialSidebar = compositionLocalOf { false }

@Composable
fun WorkspaceView(
    vm: WorkspaceViewModel,
    settings: SettingsModel,
    disconnect: () -> Unit,
    embedded: Boolean = false,
    changeAddress: suspend (String, String) -> Unit = { _, _ -> },
    menuRequest: Int = 0,
) {
    val scope = rememberCoroutineScope()
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    // The shell's app bar owns the menu button; it asks for the drawer by bumping this.
    LaunchedEffect(menuRequest) { if (menuRequest > 0) drawerState.open() }
    var showSettings by remember { mutableStateOf(false) }
    val wide = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.width.toDp() } >= 840.dp
    val chat = vm.chat
    val sidebar = vm.sidebar
    val focus = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val roomsApi = remember(vm.client) {
        RoomsApi.fromConfiguredBridge { disconnect() }
    }
    var activeRoom by remember { mutableStateOf<RoomSummary?>(null) }
    var activeBot by remember { mutableStateOf<BotSummary?>(null) }
    var showAutomation by remember { mutableStateOf(false) }

    val open: (ChatModel.Destination) -> Unit = { destination ->
        focus.clearFocus()
        keyboard?.hide()
        activeRoom = null
        activeBot = null
        chat.open(destination)
        scope.launch { drawerState.close() }
    }
    val newChat: () -> Unit = {
        focus.clearFocus()
        keyboard?.hide()
        activeRoom = null
        activeBot = null
        chat.newChat()
        scope.launch { drawerState.close() }
    }
    val openRoom: (RoomSummary) -> Unit = { room ->
        focus.clearFocus()
        keyboard?.hide()
        activeBot = null
        activeRoom = room
        scope.launch { drawerState.close() }
    }
    val openBotDetail: (BotSummary) -> Unit = { bot ->
        focus.clearFocus()
        keyboard?.hide()
        activeRoom = null
        activeBot = bot
        scope.launch { drawerState.close() }
    }

    // A chat opened by a notification bypasses the sidebar callbacks; switching the
    // chat underneath the room/bot detail must still bring that chat back into view.
    LaunchedEffect(chat.threadID, chat.selection) {
        if (activeRoom != null) activeRoom = null
        if (activeBot != null) activeBot = null
    }

    if (!embedded) {
        val lifecycleOwner = androidx.compose.ui.platform.LocalLifecycleOwner.current
        androidx.compose.runtime.DisposableEffect(lifecycleOwner) {
            val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
                if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) chat.setForeground(true)
                if (event == androidx.lifecycle.Lifecycle.Event.ON_PAUSE) chat.setForeground(false)
            }
            lifecycleOwner.lifecycle.addObserver(observer)
            onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
        }
    }

    val sidebarContent: @Composable () -> Unit = {
        CompositionLocalProvider(LocalMaterialSidebar provides embedded) {
            SidebarContent(sidebar, chat, open, newChat, roomsApi, activeRoom?.stableId, activeBot?.name, openRoom, openBotDetail)
        }
    }

    val detail: @Composable () -> Unit = {
        val room = activeRoom
        val rooms = roomsApi
        val bot = activeBot
        if (showAutomation) {
            BackHandler { showAutomation = false }
            AutomationScreen(client = vm.client, onBack = { showAutomation = false })
        } else if (bot != null && bot.name != null) {
            val profile = bot.name
            val title = bot.title ?: profile
            val detailModel = remember(vm.client, profile, bot.canonicalId) {
                BotDetailModel(
                    client = vm.client,
                    profile = profile,
                    title = title,
                    canonicalId = bot.canonicalId,
                    initialPresence = sidebar.botPresence[profile] ?: BotPresenceState.Unknown,
                )
            }
            BackHandler { activeBot = null }
            BotDetailScreen(
                model = detailModel,
                livePresence = sidebar.botPresence[profile],
                onBack = { activeBot = null },
                onOpenDm = { open(ChatModel.Destination.Bot(profile, title)) },
                embedded = embedded,
            )
        } else if (room != null && rooms != null) {
            RoomViewScreen(
                api = rooms,
                initialRoom = room,
                settings = settings,
                showMenu = !wide,
                onMenu = { scope.launch { drawerState.open() } },
                onSettings = { showSettings = true },
                embedded = embedded,
            )
        } else if (embedded) {
            // The shell's top app bar carries the title and menu button; no second header here.
            ChatView(chat, settings)
        } else {
            Column(Modifier.fillMaxSize().background(Theme.canvas)) {
                TopBar(
                    title = chat.title,
                    showMenu = !wide,
                    onMenu = { scope.launch { drawerState.open() } },
                    onAutomation = { showAutomation = true },
                    onSettings = { showSettings = true },
                )
                ChatView(chat, settings)
            }
        }
    }

    if (wide) {
        Row(Modifier.fillMaxSize().background(Theme.canvas).then(if (embedded) Modifier else Modifier.navigationBarsPadding())) {
            Column(
                Modifier
                    .width(300.dp)
                    .fillMaxHeight()
                    .background(if (embedded) MaterialTheme.colorScheme.surfaceContainerLow else Theme.sidebar)
            ) { sidebarContent() }
            Box(Modifier.width(1.dp).fillMaxHeight().background(Theme.border))
            Box(Modifier.weight(1f)) { detail() }
        }
    } else {
        ModalNavigationDrawer(
            drawerState = drawerState,
            drawerContent = {
                ModalDrawerSheet(
                    modifier = Modifier
                        .width(if (embedded) 320.dp else 300.dp)
                        .then(if (embedded) Modifier.imePadding() else Modifier),
                    drawerContainerColor = if (embedded) MaterialTheme.colorScheme.surfaceContainerLow else Theme.sidebar,
                ) {
                    Column(
                        Modifier
                            .fillMaxHeight()
                            .then(if (embedded) Modifier else Modifier.statusBarsPadding().navigationBarsPadding())
                    ) { sidebarContent() }
                }
            },
            scrimColor = androidx.compose.ui.graphics.Color(0xAA000000),
        ) {
            Box(Modifier.fillMaxSize().then(if (embedded) Modifier else Modifier.navigationBarsPadding().imePadding())) { detail() }
        }
        BackHandler(enabled = drawerState.isOpen) { scope.launch { drawerState.close() } }
    }

    if (showSettings) {
        SettingsSheet(
            client = vm.client,
            settings = settings,
            onDismiss = { showSettings = false },
            disconnect = disconnect,
            onChangeAddress = changeAddress,
        )
    }
}

@Composable
private fun TopBar(title: String, showMenu: Boolean, onMenu: () -> Unit, onAutomation: () -> Unit, onSettings: () -> Unit) {
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                .background(Theme.canvas)
                .statusBarsPadding()
                .height(48.dp)
                .padding(horizontal = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (showMenu) {
                InterfrangeIconAction(
                    icon = R.drawable.ic_menu,
                    label = "Menu",
                    onClick = onMenu,
                    tint = Theme.textDim,
                )
            }
            Text(
                title,
                style = Theme.body.copy(fontSize = 15.sp, color = Theme.textBright),
                maxLines = 1,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(horizontal = 8.dp),
            )
            InterfrangeAction(onClick = onAutomation, tint = Theme.textDim) {
                Text("Automation", style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
            }
            InterfrangeIconAction(
                icon = R.drawable.ic_settings,
                label = "Settings",
                onClick = onSettings,
                tint = Theme.textDim,
            )
        }
        Hairline()
    }
}

@Composable
private fun SidebarContent(
    model: SidebarModel,
    chat: ChatModel,
    open: (ChatModel.Destination) -> Unit,
    newChat: () -> Unit,
    roomsApi: RoomsApi?,
    activeRoomId: String?,
    activeBotProfile: String?,
    openRoom: (RoomSummary) -> Unit,
    openBotDetail: (BotSummary) -> Unit,
) {
    // While the sidebar is visible and the app is in front, keep the running dots honest.
    val lifecycleOwner = androidx.compose.ui.platform.LocalLifecycleOwner.current
    var foreground by remember { mutableStateOf(true) }
    androidx.compose.runtime.DisposableEffect(lifecycleOwner) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) foreground = true
            if (event == androidx.lifecycle.Lifecycle.Event.ON_PAUSE) foreground = false
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    var sseDown by remember { mutableStateOf(true) }
    LaunchedEffect(foreground) {
        if (!foreground) return@LaunchedEffect
        if (model.bots.isEmpty()) {
            model.refreshCatalogue()
        }
        // Push-first sync via `/api/frange/events` with a quiet 60s backstop.
        launch {
            var backoffMs = 2_000L
            while (foreground) {
                runCatching {
                    model.streamPushEvents { kind ->
                        sseDown = false
                        backoffMs = 2_000L
                        when (kind) {
                            "sessions" -> launch {
                                model.searchSessions(debounce = false)
                                chat.updateTitle(model.sessions)
                            }
                            "bots" -> launch { model.refreshCatalogue() }
                            "presence" -> launch { model.refreshBotPresence(force = true) }
                        }
                    }
                }.onFailure { sseDown = true }
                sseDown = true
                kotlinx.coroutines.delay(backoffMs)
                backoffMs = (backoffMs * 2).coerceAtMost(30_000L)
            }
        }
        while (foreground) {
            kotlinx.coroutines.delay(60_000)
            if (!foreground) break
            // The backstop only polls while the push stream is down.
            if (sseDown) {
                kotlinx.coroutines.coroutineScope {
                    launch { model.refreshCatalogue() }
                    launch { model.searchSessions(debounce = false) }
                }
            }
        }
    }

    var selecting by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<Set<String>>(emptySet()) }
    var confirmBulkDelete by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    val material = LocalMaterialSidebar.current
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (material) {
                FilledTonalButton(
                    onClick = newChat,
                    enabled = chat.canChangeThread && !selecting,
                    modifier = Modifier.fillMaxWidth(),
                ) { Text("New conversation") }
                OutlinedTextField(
                    value = model.search,
                    onValueChange = { model.search = it },
                    placeholder = { Text("Search conversations") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth(),
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { focus.clearFocus(); keyboard?.hide() }),
                )
            } else {
                InterfrangeAction(onClick = newChat, enabled = chat.canChangeThread && !selecting) {
                    Text("+ New conversation", style = Theme.body.copy(fontSize = 15.sp))
                }
                InterfrangeField(
                    value = model.search,
                    onValueChange = { model.search = it },
                    placeholder = "Search conversations",
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None, autoCorrectEnabled = false, imeAction = ImeAction.Search),
                    keyboardActions = KeyboardActions(onSearch = { focus.clearFocus(); keyboard?.hide() }),
                )
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                if (selecting) {
                    if (material) {
                        TextButton(onClick = { selecting = false; selected = emptySet() }, enabled = !deleting) { Text("Cancel") }
                        TextButton(onClick = { confirmBulkDelete = true }, enabled = selected.isNotEmpty() && !deleting && chat.canChangeThread) {
                            Text("Delete (${selected.size})", color = MaterialTheme.colorScheme.error)
                        }
                    } else {
                        InterfrangeAction(onClick = { selecting = false; selected = emptySet() }, enabled = !deleting) {
                            Text("Cancel", style = Theme.monoLabel)
                        }
                        InterfrangeAction(onClick = { confirmBulkDelete = true }, enabled = selected.isNotEmpty() && !deleting && chat.canChangeThread, tint = Theme.error) {
                            Text("Delete (${selected.size})", style = Theme.monoLabel)
                        }
                    }
                } else {
                    if (material) {
                        TextButton(onClick = { focus.clearFocus(); keyboard?.hide(); selecting = true }, enabled = chat.canChangeThread) { Text("Select conversations") }
                    } else {
                        InterfrangeAction(onClick = { focus.clearFocus(); keyboard?.hide(); selecting = true }, enabled = chat.canChangeThread) {
                            Text("Select conversations", style = Theme.monoLabel)
                        }
                    }
                }
            }
        }
        if (material) HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant) else Hairline()
        var deleteTarget by remember { mutableStateOf<Pair<String, String>?>(null) }
        var renameTarget by remember { mutableStateOf<Pair<String, String>?>(null) }
        var renameSnapshot by remember { mutableStateOf<app.frange.bridge.RenameSnapshot?>(null) }
        var renameText by remember { mutableStateOf("") }
        var renameError by remember { mutableStateOf<String?>(null) }
        var renameBusy by remember { mutableStateOf(false) }
        LazyColumn(Modifier.weight(1f).padding(vertical = 8.dp)) {
            if (!selecting && model.bots.isNotEmpty()) {
                item { SectionHeader("Bots") }
                items(model.bots.filter { it.name != null }, key = { "bot:" + it.name }) { bot ->
                    val name = bot.name!!
                    val title = bot.title ?: name
                    val presence = model.botPresence[name] ?: BotPresenceState.Unknown
                    SidebarRow(
                        title = title,
                        key = "bot:$name",
                        subtitle = bot.preview,
                        chat = chat,
                        selectionActive = activeRoomId == null && (activeBotProfile == null || activeBotProfile == name),
                        forceSelected = activeBotProfile == name,
                        presence = presence,
                    ) {
                        openBotDetail(bot)
                    }
                }
            }

            if (!selecting && roomsApi != null) {
                item(key = "rooms-section") {
                    RoomsListSection(roomsApi, activeRoomId, openRoom)
                }
            }

            if (!selecting && model.agents.isNotEmpty()) {
                item { SectionHeader("Coding agents") }
                items(model.agents.filter { it.id != null }, key = { "agent:" + it.id }) { agent ->
                    val id = agent.id!!
                    val name = agent.name ?: id
                    if (agent.available == true && model.projects.isNotEmpty()) {
                        AgentMenuRow(name, model.projects.mapNotNull { it.name }, chat) { project ->
                            open(ChatModel.Destination.NewAgent(id, name, project))
                        }
                    } else {
                        SidebarRow(name, "agent:$id", agent.note, chat, available = agent.available == true) {
                            open(ChatModel.Destination.NewAgent(id, name, null))
                        }
                    }
                }
            }

            if (model.agentThreads.isNotEmpty()) {
                item { SectionHeader("Recent agent threads") }
                items(model.agentThreads.filter { it.threadId != null }, key = { "agentThread:" + it.threadId }) { thread ->
                    val id = thread.threadId!!
                    val title = thread.title ?: "Agent conversation"
                    val name = model.agents.firstOrNull { it.id == thread.agent }?.name ?: thread.agent
                    val key = "agentThread:$id"
                    SidebarRow(title, key, name, chat, running = thread.running == true, onDelete = { deleteTarget = id to title }, selecting = selecting, checked = key in selected, enabled = !deleting, selectionActive = activeRoomId == null) {
                        if (selecting) { selected = if (key in selected) selected - key else selected + key; return@SidebarRow }
                        open(ChatModel.Destination.AgentThreadDest(id, title, name))
                    }
                }
            }

            for (group in groupedSessions(model.sessions)) {
                item { SectionHeader(group.first) }
                items(group.second, key = { "session:" + it.id }) { session ->
                    val id = session.id ?: return@items
                    val title = session.title?.ifBlank { null } ?: session.preview?.ifBlank { null } ?: "Untitled conversation"
                    val key = "session:$id"
                    SidebarRow(title, key, session.preview, chat, running = session.running == true, onRename = if (title == "Bot Chat") null else {{
                        scope.launch {
                            try { val snapshot = model.renameSnapshot(id); renameSnapshot = snapshot; renameText = snapshot.title?.takeIf { it.isNotBlank() } ?: title; renameError = null; renameTarget = id to title }
                            catch (e: Exception) { model.error = e.message ?: "Couldn’t prepare rename." }
                        }
                    }}, onDelete = { deleteTarget = id to title }, selecting = selecting, checked = key in selected, enabled = !deleting, selectionActive = activeRoomId == null) {
                        if (selecting) { selected = if (key in selected) selected - key else selected + key; return@SidebarRow }
                        open(ChatModel.Destination.Session(id, title))
                    }
                }
            }

            item {
                val scope = rememberCoroutineScope()
                when {
                    model.loading -> LoadingLabel("Loading conversations…", Modifier.padding(16.dp))
                    model.cursor != null -> InterfrangeAction(
                        onClick = { scope.launch { model.loadMore() } },
                        tint = Theme.accent,
                        modifier = Modifier.padding(16.dp),
                    ) {
                        Text("Load more conversations", style = Theme.body.copy(fontSize = 14.sp))
                    }
                    model.sessions.isEmpty() -> Text(
                        "No conversations",
                        style = Theme.body.copy(fontSize = 13.sp, color = Theme.textFaint),
                        modifier = Modifier.padding(16.dp),
                    )
                }
                model.error?.let {
                    Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.error), modifier = Modifier.padding(16.dp))
                }
            }
        }
        renameTarget?.let { (id, _) ->
            AlertDialog(
                onDismissRequest = { if (!renameBusy) renameTarget = null },
                title = { Text("Rename conversation") },
                text = { Column {
                    OutlinedTextField(value = renameText, onValueChange = { renameText = it }, label = { Text("Conversation name") }, singleLine = true)
                    renameError?.let {
                        Text(it, color = Theme.error)
                        InterfrangeAction(onClick = {
                            renameBusy = true
                            scope.launch {
                                try { renameSnapshot = model.renameSnapshot(id); renameError = "Conversation refreshed. Review your name and select Save." }
                                catch (e: Exception) { renameError = e.message ?: "Couldn’t refresh conversation." }
                                finally { renameBusy = false }
                            }
                        }, enabled = !renameBusy) { Text("Refresh conversation") }
                    }
                } },
                confirmButton = { InterfrangeAction(onClick = {
                    val name = renameText.trim()
                    val snapshot = renameSnapshot
                    if (name.isEmpty() || name.length > 200) renameError = "Enter a name of 1 to 200 characters."
                    else if (snapshot != null) {
                        renameBusy = true
                        scope.launch {
                            try { val saved = model.renameSession(snapshot, name); chat.applyRenamedTitle(id, saved); renameTarget = null; model.searchSessions(debounce = false) }
                            catch (e: Exception) { renameError = e.message ?: "Couldn’t rename. Try again." }
                            finally { renameBusy = false }
                        }
                    }
                }, enabled = !renameBusy) { Text("Save") } },
                dismissButton = { InterfrangeAction(onClick = { renameTarget = null }, enabled = !renameBusy) { Text("Cancel") } },
            )
        }
        deleteTarget?.let { (id, _) ->
            AlertDialog(
                onDismissRequest = { deleteTarget = null },
                containerColor = Theme.raised,
                titleContentColor = Theme.textBright,
                textContentColor = Theme.text,
                title = { Text("Delete this conversation?", style = Theme.body.copy(fontWeight = FontWeight.SemiBold)) },
                text = { Text("It is removed from Hermes for good.", style = Theme.body) },
                confirmButton = {
                    InterfrangeAction(
                        onClick = {
                            deleteTarget = null
                            scope.launch {
                                if (model.deleteSession(id) && (chat.selection == "session:$id" || chat.selection == "agentThread:$id")) chat.newChat()
                            }
                        },
                        tint = Theme.error,
                    ) { Text("Delete", style = Theme.body) }
                },
                dismissButton = {
                    InterfrangeAction(onClick = { deleteTarget = null }) { Text("Cancel", style = Theme.body) }
                },
            )
        }
        if (confirmBulkDelete) {
            AlertDialog(
                onDismissRequest = { confirmBulkDelete = false },
                containerColor = Theme.raised,
                titleContentColor = Theme.textBright,
                textContentColor = Theme.text,
                title = { Text("Delete ${selected.size} conversations?", style = Theme.body.copy(fontWeight = FontWeight.SemiBold)) },
                text = { Text("These conversations are removed from Hermes for good.", style = Theme.body) },
                confirmButton = {
                    InterfrangeAction(onClick = {
                        confirmBulkDelete = false
                        val targets = selected
                        if (targets.isNotEmpty() && chat.canChangeThread) {
                            deleting = true
                            scope.launch {
                                val failed = mutableSetOf<String>()
                                for (key in targets) {
                                    val id = key.substringAfter(':')
                                    if (model.deleteSession(id)) {
                                        selected = selected - key
                                        if (chat.selection == key) chat.newChat()
                                    } else failed.add(key)
                                }
                                deleting = false
                                if (failed.isEmpty()) selecting = false
                                else model.error = "Couldn't delete ${failed.size} conversation(s). Try again."
                            }
                        }
                    }, tint = Theme.error) { Text("Delete", style = Theme.body) }
                },
                dismissButton = { InterfrangeAction(onClick = { confirmBulkDelete = false }) { Text("Cancel", style = Theme.body) } },
            )
        }
    }
}

@Composable
private fun SectionHeader(title: String) {
    val material = LocalMaterialSidebar.current
    Text(
        title,
        style = if (material) MaterialTheme.typography.labelLarge else Theme.monoLabel,
        color = if (material) MaterialTheme.colorScheme.onSurfaceVariant else Theme.textFaint,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp).padding(top = 8.dp),
    )
}

@Composable
private fun SidebarRow(
    title: String,
    key: String,
    subtitle: String?,
    chat: ChatModel,
    available: Boolean = true,
    running: Boolean = false,
    onDelete: (() -> Unit)? = null,
    onRename: (() -> Unit)? = null,
    selecting: Boolean = false,
    checked: Boolean = false,
    enabled: Boolean = true,
    selectionActive: Boolean = true,
    forceSelected: Boolean = false,
    presence: BotPresenceState? = null,
    action: () -> Unit,
) {
    val material = LocalMaterialSidebar.current
    val selected = forceSelected || (selectionActive && chat.selection == key)
    val runningDot = running || (selected && chat.isRunning)
    var menu by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier
                .fillMaxWidth()
                .background(
                    if (selected && !selecting) {
                        if (material) MaterialTheme.colorScheme.secondaryContainer else Theme.raised
                    } else androidx.compose.ui.graphics.Color.Transparent,
                )
                .then(if (selecting) Modifier.semantics { stateDescription = if (checked) "Selected" else "Not selected" } else Modifier)
                .then(
                    if (onDelete != null && !selecting) {
                        Modifier.combinedClickable(
                            interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                            indication = null,
                            enabled = chat.canChangeThread && available && enabled,
                            onClick = action,
                            onLongClick = { menu = true },
                        )
                    } else {
                        Modifier.clickablePlain(enabled = chat.canChangeThread && available && enabled, onClick = action)
                    }
                )
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (selecting) Checkbox(checked = checked, onCheckedChange = null)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                val icon = when {
                    key.startsWith("agent") -> "⌁ "
                    key.startsWith("bot:") -> "◦ "
                    else -> "› "
                }
                Text(
                    if (material) title else icon + title,
                    style = if (material) {
                        MaterialTheme.typography.bodyLarge.copy(
                            color = if (available) {
                                if (selected) MaterialTheme.colorScheme.onSecondaryContainer else MaterialTheme.colorScheme.onSurface
                            } else MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    } else Theme.body.copy(
                        fontSize = 14.sp,
                        color = if (available) (if (selected) Theme.textBright else Theme.text) else Theme.textFaint,
                    ),
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (!subtitle.isNullOrEmpty()) {
                    Text(
                        subtitle,
                        style = if (material) MaterialTheme.typography.bodyMedium.copy(color = MaterialTheme.colorScheme.onSurfaceVariant)
                        else Theme.body.copy(fontSize = 12.sp, color = Theme.textFaint),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            if (presence != null && presence != BotPresenceState.None && presence != BotPresenceState.Unknown) {
                Box(
                    Modifier
                        .padding(start = 8.dp)
                        .size(7.dp)
                        .clip(androidx.compose.foundation.shape.CircleShape)
                        .background(presenceColor(presence))
                        .semantics { contentDescription = BotDetailParser.presenceLabel(presence) },
                )
            } else if (runningDot) {
                Box(
                    Modifier
                        .padding(start = 8.dp)
                        .size(6.dp)
                        .clip(androidx.compose.foundation.shape.CircleShape)
                        .background(Theme.accent)
                        .semantics { contentDescription = "Running" },
                )
            }
        }
        if (onDelete != null && !selecting) {
            DropdownMenu(
                expanded = menu,
                onDismissRequest = { menu = false },
                containerColor = if (material) MaterialTheme.colorScheme.surfaceContainerHigh else Theme.raised,
            ) {
                if (onRename != null) DropdownMenuItem(text = { Text("Rename conversation") }, onClick = { menu = false; onRename() })
                DropdownMenuItem(
                    text = { Text("Delete conversation", color = Theme.error) },
                    enabled = !(chat.isRunning && selected),
                    onClick = { menu = false; onDelete() },
                )
            }
        }
    }
}

@Composable
private fun AgentMenuRow(name: String, projects: List<String>, chat: ChatModel, open: (String?) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        Column(
            Modifier
                .fillMaxWidth()
                .clickablePlain(enabled = chat.canChangeThread) { expanded = true }
                .padding(horizontal = 16.dp, vertical = 8.dp),
        ) {
            Text("⌁ $name", style = Theme.body.copy(fontSize = 14.sp, color = Theme.accent), maxLines = 1)
        }
        DropdownMenu(
            expanded = expanded,
            onDismissRequest = { expanded = false },
            containerColor = Theme.raised,
        ) {
            DropdownMenuItem(
                text = { Text("Default project", color = Theme.text) },
                onClick = { expanded = false; open(null) },
            )
            for (project in projects) {
                DropdownMenuItem(
                    text = { Text(project, color = Theme.text) },
                    onClick = { expanded = false; open(project) },
                )
            }
        }
    }
}

private fun Modifier.clickablePlain(enabled: Boolean, onClick: () -> Unit): Modifier =
    this.then(
        Modifier.clickable(
            interactionSource = androidx.compose.foundation.interaction.MutableInteractionSource(),
            indication = null,
            enabled = enabled,
            onClick = onClick,
        )
    )

internal fun groupedSessions(sessions: List<SessionSummary>): List<Pair<String, List<SessionSummary>>> {
    val calendar = Calendar.getInstance()
    calendar.set(Calendar.HOUR_OF_DAY, 0)
    calendar.set(Calendar.MINUTE, 0)
    calendar.set(Calendar.SECOND, 0)
    calendar.set(Calendar.MILLISECOND, 0)
    val today = calendar.timeInMillis
    val earlier = today - 7L * 24 * 60 * 60 * 1000
    val groups = mutableListOf<Pair<String, MutableList<SessionSummary>>>()
    for (session in sessions) {
        val timestamp = session.lastActiveAt ?: session.startedAt
        val title = if (timestamp == null) {
            "Conversations"
        } else {
            val millis = (timestamp * 1000).toLong()
            val day = Calendar.getInstance().apply {
                timeInMillis = millis
                set(Calendar.HOUR_OF_DAY, 0)
                set(Calendar.MINUTE, 0)
                set(Calendar.SECOND, 0)
                set(Calendar.MILLISECOND, 0)
            }.timeInMillis
            when {
                day == today -> "Today"
                day == today - 24L * 60 * 60 * 1000 -> "Yesterday"
                millis >= earlier -> "Previous 7 days"
                else -> java.text.SimpleDateFormat("MMMM yyyy", java.util.Locale.getDefault()).format(millis)
            }
        }
        val index = groups.indexOfFirst { it.first == title }
        if (index >= 0) groups[index].second.add(session)
        else groups.add(title to mutableListOf(session))
    }
    return groups
}
