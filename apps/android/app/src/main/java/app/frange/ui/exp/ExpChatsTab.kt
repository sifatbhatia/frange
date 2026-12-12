package app.frange.ui.exp

import androidx.compose.foundation.background
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalLifecycleOwner
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.frange.store.ChatModel
import app.frange.store.SettingsModel
import app.frange.store.WorkspaceViewModel
import app.frange.ui.ChatView
import app.frange.ui.groupedSessions
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The experimental Chats destination: a full Material 3 conversation list.
 * Tapping a row opens the conversation full-screen (the shell app bar grows a
 * back arrow); there is no drawer or sidebar in this shell.
 */
@Composable
fun ExpChatsTab(
    vm: WorkspaceViewModel,
    settings: SettingsModel,
    detail: Boolean,
    onDetail: (Boolean) -> Unit,
) {
    val chat = vm.chat
    val sidebar = vm.sidebar
    val scope = rememberCoroutineScope()

    // Keep the list honest while this destination is composed: push-first sync
    // with a quiet backstop, paused when the app is not in front.
    val lifecycleOwner = LocalLifecycleOwner.current
    var foreground by remember { mutableStateOf(true) }
    DisposableEffect(lifecycleOwner) {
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
        if (sidebar.sessions.isEmpty()) sidebar.searchSessions(debounce = false)
        launch {
            var backoffMs = 2_000L
            while (foreground) {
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
        while (foreground) {
            delay(60_000)
            if (!foreground) break
            // The backstop only polls while the push stream is down.
            if (sseDown) sidebar.searchSessions(debounce = false)
        }
    }
    // A conversation opened elsewhere (notification, bot DM) lands in the detail view.
    LaunchedEffect(chat.selection) { if (chat.selection != null) onDetail(true) }

    if (detail) {
        ChatView(chat, settings)
        return
    }

    var deleteTarget by remember { mutableStateOf<Pair<String, String>?>(null) }
    var renameTarget by remember { mutableStateOf<String?>(null) }
    var renameSnapshot by remember { mutableStateOf<app.frange.bridge.RenameSnapshot?>(null) }
    var renameText by remember { mutableStateOf("") }
    var renameError by remember { mutableStateOf<String?>(null) }
    var renameBusy by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
        OutlinedTextField(
            value = sidebar.search,
            onValueChange = { sidebar.search = it },
            placeholder = { Text("Search conversations") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        )
        sidebar.error?.let {
            Text(
                it,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(horizontal = 16.dp),
            )
        }
        LazyColumn(Modifier.weight(1f)) {
            item(key = "new-chat") {
                FilledTonalButton(
                    onClick = { chat.newChat(); onDetail(true) },
                    enabled = chat.canChangeThread,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
                ) { Text("New conversation") }
            }

            if (sidebar.agentThreads.isNotEmpty()) {
                item(key = "agent-threads-header") { ListHeader("Agent threads") }
                items(sidebar.agentThreads.filter { it.threadId != null }, key = { "agentThread:" + it.threadId }) { thread ->
                    val id = thread.threadId ?: return@items
                    val title = thread.title ?: "Agent conversation"
                    val name = sidebar.agents.firstOrNull { it.id == thread.agent }?.name ?: thread.agent
                    ConversationRow(
                        title = title,
                        subtitle = name,
                        running = thread.running == true,
                        selected = chat.selection == "agentThread:$id",
                        enabled = chat.canChangeThread,
                        onOpen = { chat.open(ChatModel.Destination.AgentThreadDest(id, title, name)); onDetail(true) },
                        onDelete = { deleteTarget = id to title },
                    )
                }
            }

            for (group in groupedSessions(sidebar.sessions)) {
                item(key = "group:" + group.first) { ListHeader(group.first) }
                items(group.second, key = { "session:" + it.id }) { session ->
                    val id = session.id ?: return@items
                    val title = session.title?.ifBlank { null } ?: session.preview?.ifBlank { null } ?: "Untitled conversation"
                    ConversationRow(
                        title = title,
                        subtitle = session.preview,
                        running = session.running == true,
                        selected = chat.selection == "session:$id",
                        enabled = chat.canChangeThread,
                        onOpen = { chat.open(ChatModel.Destination.Session(id, title)); onDetail(true) },
                        onRename = if (title == "Bot Chat") null else {{
                            scope.launch {
                                try {
                                    val snapshot = sidebar.renameSnapshot(id)
                                    renameSnapshot = snapshot
                                    renameText = snapshot.title?.takeIf { it.isNotBlank() } ?: title
                                    renameError = null
                                    renameTarget = id
                                } catch (e: Exception) {
                                    sidebar.error = e.message ?: "Couldn’t prepare rename."
                                }
                            }
                        }},
                        onDelete = { deleteTarget = id to title },
                    )
                }
            }

            item(key = "list-footer") {
                Box(Modifier.fillMaxWidth().padding(16.dp), contentAlignment = Alignment.Center) {
                    if (sidebar.loading) {
                        CircularProgressIndicator(Modifier.size(24.dp))
                    } else if (sidebar.cursor != null) {
                        TextButton(onClick = { scope.launch { sidebar.loadMore() } }) { Text("Load more") }
                    }
                }
            }
        }
    }

    renameTarget?.let { id ->
        AlertDialog(
            onDismissRequest = { if (!renameBusy) renameTarget = null },
            title = { Text("Rename conversation") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = renameText,
                        onValueChange = { renameText = it },
                        label = { Text("Conversation name") },
                        singleLine = true,
                    )
                    renameError?.let {
                        Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
                        TextButton(onClick = {
                            renameBusy = true
                            scope.launch {
                                try {
                                    renameSnapshot = sidebar.renameSnapshot(id)
                                    renameError = "Conversation refreshed. Review your name and select Save."
                                } catch (e: Exception) {
                                    renameError = e.message ?: "Couldn’t refresh conversation."
                                } finally {
                                    renameBusy = false
                                }
                            }
                        }, enabled = !renameBusy) { Text("Refresh conversation") }
                    }
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    val name = renameText.trim()
                    val snapshot = renameSnapshot
                    if (name.isEmpty() || name.length > 200) renameError = "Enter a name of 1 to 200 characters."
                    else if (snapshot != null) {
                        renameBusy = true
                        scope.launch {
                            try {
                                val saved = sidebar.renameSession(snapshot, name)
                                chat.applyRenamedTitle(id, saved)
                                renameTarget = null
                                sidebar.searchSessions(debounce = false)
                            } catch (e: Exception) {
                                renameError = e.message ?: "Couldn’t rename. Try again."
                            } finally {
                                renameBusy = false
                            }
                        }
                    }
                }, enabled = !renameBusy) { Text("Save") }
            },
            dismissButton = { TextButton(onClick = { renameTarget = null }, enabled = !renameBusy) { Text("Cancel") } },
        )
    }

    deleteTarget?.let { (id, title) ->
        AlertDialog(
            onDismissRequest = { deleteTarget = null },
            title = { Text("Delete “$title”?") },
            text = { Text("It is removed from Hermes for good.") },
            confirmButton = {
                TextButton(onClick = {
                    deleteTarget = null
                    scope.launch {
                        if (sidebar.deleteSession(id)) {
                            if (chat.selection == "session:$id" || chat.selection == "agentThread:$id") {
                                chat.newChat()
                                onDetail(false)
                            }
                        }
                    }
                }) { Text("Delete", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { deleteTarget = null }) { Text("Cancel") } },
        )
    }
}

@Composable
private fun ListHeader(title: String) {
    Text(
        title,
        style = MaterialTheme.typography.labelLarge,
        color = MaterialTheme.colorScheme.onSurfaceVariant,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp).padding(top = 8.dp),
    )
}

@Composable
private fun ConversationRow(
    title: String,
    subtitle: String?,
    running: Boolean,
    selected: Boolean,
    enabled: Boolean,
    onOpen: () -> Unit,
    onRename: (() -> Unit)? = null,
    onDelete: (() -> Unit)? = null,
) {
    var menu by remember { mutableStateOf(false) }
    Box {
        ListItem(
            headlineContent = { Text(title, maxLines = 1) },
            supportingContent = { if (!subtitle.isNullOrEmpty()) Text(subtitle, maxLines = 1) },
            trailingContent = {
                if (running) {
                    Box(
                        Modifier
                            .size(8.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.primary)
                            .semantics { contentDescription = "Running" },
                    )
                }
            },
            colors = ListItemDefaults.colors(
                containerColor = if (selected) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surface,
                headlineColor = if (selected) MaterialTheme.colorScheme.onSecondaryContainer else MaterialTheme.colorScheme.onSurface,
                supportingColor = MaterialTheme.colorScheme.onSurfaceVariant,
            ),
            modifier = Modifier
                .combinedClickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    enabled = enabled,
                    onClick = onOpen,
                    onLongClick = { if (onRename != null || onDelete != null) menu = true },
                ),
        )
        if (onRename != null || onDelete != null) {
            DropdownMenu(
                expanded = menu,
                onDismissRequest = { menu = false },
                containerColor = MaterialTheme.colorScheme.surfaceContainerHigh,
            ) {
                if (onRename != null) DropdownMenuItem(text = { Text("Rename conversation") }, onClick = { menu = false; onRename() })
                if (onDelete != null) DropdownMenuItem(
                    text = { Text("Delete conversation", color = MaterialTheme.colorScheme.error) },
                    onClick = { menu = false; onDelete() },
                )
            }
        }
    }
    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
}
