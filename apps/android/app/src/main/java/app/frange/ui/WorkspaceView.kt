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
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.ModalNavigationDrawer
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.DrawerValue
import androidx.compose.material3.rememberDrawerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalWindowInfo
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.kit.ModelNames
import app.frange.kit.SessionSummary
import app.frange.store.ChatModel
import app.frange.store.SettingsModel
import app.frange.store.SidebarModel
import app.frange.store.WorkspaceViewModel
import java.util.Calendar
import kotlinx.coroutines.launch

@Composable
fun WorkspaceView(vm: WorkspaceViewModel, settings: SettingsModel, disconnect: () -> Unit) {
    val scope = rememberCoroutineScope()
    val drawerState = rememberDrawerState(DrawerValue.Closed)
    var showSettings by remember { mutableStateOf(false) }
    val wide = with(LocalDensity.current) { LocalWindowInfo.current.containerSize.width.toDp() } >= 840.dp
    val chat = vm.chat
    val sidebar = vm.sidebar

    val open: (ChatModel.Destination) -> Unit = { destination ->
        chat.open(destination)
        scope.launch { drawerState.close() }
    }
    val newChat: () -> Unit = {
        chat.newChat()
        scope.launch { drawerState.close() }
    }

    val sidebarContent: @Composable () -> Unit = {
        SidebarContent(sidebar, chat, open, newChat)
    }

    val detail: @Composable () -> Unit = {
        Column(Modifier.fillMaxSize().background(Theme.canvas)) {
            TopBar(
                title = chat.title,
                showMenu = !wide,
                onMenu = { scope.launch { drawerState.open() } },
                onSettings = { showSettings = true },
            )
            ChatView(chat, settings)
        }
    }

    if (wide) {
        Row(Modifier.fillMaxSize().background(Theme.canvas)) {
            Column(
                Modifier
                    .width(300.dp)
                    .fillMaxHeight()
                    .background(Theme.sidebar)
            ) { sidebarContent() }
            Box(Modifier.width(1.dp).fillMaxHeight().background(Theme.border))
            Box(Modifier.weight(1f)) { detail() }
        }
    } else {
        ModalNavigationDrawer(
            drawerState = drawerState,
            drawerContent = {
                Column(
                    Modifier
                        .width(300.dp)
                        .fillMaxHeight()
                        .background(Theme.sidebar)
                        .statusBarsPadding()
                ) { sidebarContent() }
            },
            scrimColor = androidx.compose.ui.graphics.Color(0xAA000000),
        ) {
            detail()
        }
        BackHandler(enabled = drawerState.isOpen) { scope.launch { drawerState.close() } }
    }

    if (showSettings) {
        ModalBottomSheet(
            onDismissRequest = { showSettings = false },
            containerColor = Theme.canvas,
            contentColor = Theme.text,
        ) {
            Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                Text("Settings", style = Theme.body.copy(fontWeight = FontWeight.SemiBold, color = Theme.textBright))
                Hairline()
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Play sounds", style = Theme.body, modifier = Modifier.weight(1f))
                    Switch(
                        checked = settings.sounds,
                        onCheckedChange = { settings.sounds = it },
                        colors = SwitchDefaults.colors(
                            checkedTrackColor = Theme.accent,
                            checkedThumbColor = Theme.canvas,
                            uncheckedTrackColor = Theme.raised,
                            uncheckedThumbColor = Theme.textDim,
                            uncheckedBorderColor = Theme.border,
                        ),
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Notifications", style = Theme.body, modifier = Modifier.weight(1f))
                    Switch(
                        checked = settings.notifications,
                        onCheckedChange = { settings.notifications = it },
                        colors = SwitchDefaults.colors(
                            checkedTrackColor = Theme.accent,
                            checkedThumbColor = Theme.canvas,
                            uncheckedTrackColor = Theme.raised,
                            uncheckedThumbColor = Theme.textDim,
                            uncheckedBorderColor = Theme.border,
                        ),
                    )
                }
                FrangeAction(onClick = {
                    showSettings = false
                    disconnect()
                }, tint = Theme.error) {
                    Text("Disconnect bridge", style = Theme.body)
                }
            }
        }
    }
}

@Composable
private fun TopBar(title: String, showMenu: Boolean, onMenu: () -> Unit, onSettings: () -> Unit) {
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
                FrangeAction(onClick = onMenu, tint = Theme.textDim) {
                    Text("☰", style = Theme.monoLabel.copy(fontSize = 16.sp))
                }
            }
            Text(
                title,
                style = Theme.body.copy(fontSize = 15.sp, color = Theme.textBright),
                maxLines = 1,
                overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f).padding(horizontal = 8.dp),
            )
            FrangeAction(onClick = onSettings, tint = Theme.textDim) {
                Text("Settings", style = Theme.monoLabel)
            }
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
) {
    Column(Modifier.fillMaxSize()) {
        Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
            FrangeAction(onClick = newChat, enabled = chat.canChangeThread) {
                Text("+ New conversation", style = Theme.body.copy(fontSize = 15.sp))
            }
            FrangeField(
                value = model.search,
                onValueChange = { model.search = it },
                placeholder = "Search conversations",
            )
        }
        Hairline()
        var deleteTarget by remember { mutableStateOf<Pair<String, String>?>(null) }
        LazyColumn(Modifier.weight(1f).padding(vertical = 8.dp)) {
            if (model.bots.isNotEmpty()) {
                item { SectionHeader("Bots") }
                items(model.bots.filter { it.name != null }, key = { "bot:" + it.name }) { bot ->
                    val name = bot.name!!
                    val title = bot.title ?: name
                    SidebarRow(title, "bot:$name", bot.preview, chat) {
                        open(ChatModel.Destination.Bot(name, title))
                    }
                }
            }

            if (model.agents.isNotEmpty()) {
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
                    SidebarRow(title, "agentThread:$id", name, chat, onDelete = { deleteTarget = id to title }) {
                        open(ChatModel.Destination.AgentThreadDest(id, title, name))
                    }
                }
            }

            for (group in groupedSessions(model.sessions)) {
                item { SectionHeader(group.first) }
                items(group.second, key = { "session:" + it.id }) { session ->
                    val id = session.id ?: return@items
                    val title = session.title?.ifBlank { null } ?: session.preview?.ifBlank { null } ?: "Untitled conversation"
                    SidebarRow(title, "session:$id", session.preview, chat, onDelete = { deleteTarget = id to title }) {
                        open(ChatModel.Destination.Session(id, title))
                    }
                }
            }

            item {
                val scope = rememberCoroutineScope()
                when {
                    model.loading -> LoadingLabel("Loading conversations…", Modifier.padding(16.dp))
                    model.cursor != null -> FrangeAction(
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
        val scope = rememberCoroutineScope()
        deleteTarget?.let { (id, _) ->
            AlertDialog(
                onDismissRequest = { deleteTarget = null },
                containerColor = Theme.raised,
                titleContentColor = Theme.textBright,
                textContentColor = Theme.text,
                title = { Text("Delete this conversation?", style = Theme.body.copy(fontWeight = FontWeight.SemiBold)) },
                text = { Text("It is removed from Hermes for good.", style = Theme.body) },
                confirmButton = {
                    FrangeAction(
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
                    FrangeAction(onClick = { deleteTarget = null }) { Text("Cancel", style = Theme.body) }
                },
            )
        }
    }
}

@Composable
private fun SectionHeader(title: String) {
    Text(
        title,
        style = Theme.monoLabel.copy(color = Theme.textFaint),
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
    onDelete: (() -> Unit)? = null,
    action: () -> Unit,
) {
    val selected = chat.selection == key
    var menu by remember { mutableStateOf(false) }
    Box {
        Column(
            Modifier
                .fillMaxWidth()
                .background(if (selected) Theme.raised else androidx.compose.ui.graphics.Color.Transparent)
                .then(
                    if (onDelete != null) {
                        Modifier.combinedClickable(
                            interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                            indication = null,
                            enabled = chat.canChangeThread && available,
                            onClick = action,
                            onLongClick = { menu = true },
                        )
                    } else {
                        Modifier.clickablePlain(enabled = chat.canChangeThread && available, onClick = action)
                    }
                )
                .padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(2.dp),
        ) {
        val icon = when {
            key.startsWith("agent") -> "⌁ "
            key.startsWith("bot:") -> "◦ "
            else -> "› "
        }
        Text(
            icon + title,
            style = Theme.body.copy(
                fontSize = 14.sp,
                color = if (available) (if (selected) Theme.textBright else Theme.text) else Theme.textFaint,
            ),
            maxLines = 2,
        )
        if (!subtitle.isNullOrEmpty()) {
            Text(subtitle, style = Theme.body.copy(fontSize = 12.sp, color = Theme.textFaint), maxLines = 1)
        }
        }
        if (onDelete != null) {
            DropdownMenu(
                expanded = menu,
                onDismissRequest = { menu = false },
                containerColor = Theme.raised,
            ) {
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

private fun groupedSessions(sessions: List<SessionSummary>): List<Pair<String, List<SessionSummary>>> {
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
