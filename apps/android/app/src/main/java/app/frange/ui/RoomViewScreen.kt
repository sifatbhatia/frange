@file:OptIn(androidx.compose.foundation.ExperimentalFoundationApi::class)

package app.frange.ui

import android.provider.OpenableColumns
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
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
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.TextFieldValue
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.bridge.RoomsApi
import app.frange.kit.MarkdownBlock
import app.frange.kit.MediaRef
import app.frange.kit.RoomContinueDiscussion
import app.frange.kit.RoomRetry
import app.frange.kit.RoomSummary
import app.frange.kit.RoomTranscriptRow
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import app.frange.mobile.R
import app.frange.store.RoomApproval
import app.frange.store.RoomScreenModel
import app.frange.store.SettingsModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Full multi-party room surface. Navigation chrome stays here so Stop is never a composer control. */
@Composable
fun RoomViewScreen(
    api: RoomsApi,
    initialRoom: RoomSummary,
    settings: SettingsModel,
    showMenu: Boolean,
    onMenu: () -> Unit,
    onSettings: () -> Unit,
    embedded: Boolean = false,
) {
    val scope = rememberCoroutineScope()
    val context = androidx.compose.ui.platform.LocalContext.current
    val reducedMotion = remember(context) {
        runCatching {
            android.provider.Settings.Global.getFloat(
                context.contentResolver,
                android.provider.Settings.Global.ANIMATOR_DURATION_SCALE,
                1f,
            ) == 0f
        }.getOrDefault(false)
    }
    val model = remember(initialRoom.stableId) { RoomScreenModel(api, initialRoom, scope, settings, reducedMotion) }
    LaunchedEffect(model) { model.start() }
    DisposableEffect(model) { onDispose { model.close() } }

    val clipboard = LocalClipboardManager.current
    var copying by remember { mutableStateOf(false) }
    val copyScope = rememberCoroutineScope()
    val copy: (String) -> Unit = { text ->
        clipboard.setText(AnnotatedString(text))
        settings.play(SettingsModel.Sound.Copy)
        copying = true
        copyScope.launch {
            delay(1000)
            copying = false
        }
    }

    Column(Modifier.fillMaxSize().background(Theme.canvas).imePadding()) {
        RoomHeader(model, showMenu, onMenu, onSettings, embedded)
        PresenceStrip(model)
        Box(Modifier.weight(1f).fillMaxWidth()) {
            val density = LocalDensity.current
            var composerHeight by remember { mutableStateOf(0.dp) }
            RoomTranscript(model, copy, Modifier.fillMaxSize(), composerHeight)
            Column(
                Modifier
                    .align(Alignment.BottomCenter)
                    .onSizeChanged { composerHeight = with(density) { it.height.toDp() } }
                    .background(Theme.canvas.copy(alpha = 0.96f)),
            ) {
                Hairline()
                RoomComposer(model, copying)
            }
        }
    }
}

@Composable
private fun RoomHeader(
    model: RoomScreenModel,
    showMenu: Boolean,
    onMenu: () -> Unit,
    onSettings: () -> Unit,
    embedded: Boolean = false,
) {
    Column {
        Row(
            Modifier
                .fillMaxWidth()
                .background(Theme.canvas)
                .then(if (embedded) Modifier else Modifier.statusBarsPadding())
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
            Column(Modifier.weight(1f).padding(horizontal = 8.dp)) {
                Text(
                    model.room.name ?: "Room",
                    style = Theme.body.copy(fontSize = 15.sp, color = Theme.textBright),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    "${model.memberCount} members",
                    style = Theme.monoLabel.copy(color = Theme.textFaint),
                    maxLines = 1,
                )
            }
            val routing = model.context?.routing
            val leadId = model.context?.leadMemberId
            val members = model.room.members.orEmpty()
            val leadHandle = members.firstOrNull { it.memberId == leadId }?.let { it.handle ?: it.profile }
            var routingMenu by remember { mutableStateOf(false) }
            Box {
                InterfrangeAction(onClick = { routingMenu = true }, tint = Theme.textDim) {
                    Text(
                        when {
                            routing == "auto" -> "Auto"
                            routing == "lead" && !leadHandle.isNullOrBlank() -> "Lead: @$leadHandle"
                            else -> "Everyone"
                        },
                        style = Theme.monoLabel.copy(color = Theme.textDim),
                        maxLines = 1,
                    )
                }
                androidx.compose.material3.DropdownMenu(
                    expanded = routingMenu,
                    onDismissRequest = { routingMenu = false },
                    containerColor = Theme.raised,
                ) {
                    androidx.compose.material3.DropdownMenuItem(
                        text = { Text("Auto (smart pick)", color = Theme.text) },
                        onClick = { routingMenu = false; model.setRouting("auto", null) },
                    )
                    androidx.compose.material3.DropdownMenuItem(
                        text = { Text("Everyone (all reply)", color = Theme.text) },
                        onClick = { routingMenu = false; model.setRouting("everyone", null) },
                    )
                    for (m in members) {
                        val mid = m.memberId ?: continue
                        val h = m.handle ?: m.profile ?: mid
                        androidx.compose.material3.DropdownMenuItem(
                            text = { Text("Lead: @$h", color = Theme.text) },
                            onClick = { routingMenu = false; model.setRouting("lead", mid) },
                        )
                    }
                }
            }
            val continueTarget = visibleContinueTarget(model)
            if (continueTarget != null && !model.running) {
                val id = continueTarget.discussionEventId.orEmpty()
                InterfrangeAction(
                    onClick = { model.continueDiscussion(continueTarget) },
                    enabled = id !in model.continuingDiscussions,
                ) {
                    Text(if (id in model.continuingDiscussions) "Continuing…" else "Continue", style = Theme.monoLabel)
                }
            }
            if (model.running) {
                if (model.stopping) {
                    Box(Modifier.size(48.dp), contentAlignment = Alignment.Center) { Blocks() }
                } else {
                    InterfrangeIconAction(
                        icon = R.drawable.ic_stop,
                        label = "Stop room",
                        onClick = model::stop,
                        tint = Theme.error,
                    )
                }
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

private fun visibleContinueTarget(model: RoomScreenModel): RoomContinueDiscussion? {
    val row = model.rows.lastOrNull { it.continueDiscussion?.discussionEventId?.isNotEmpty() == true } ?: return null
    val target = row.continueDiscussion ?: return null
    val id = target.discussionEventId.orEmpty()
    if (id in model.continuedDiscussions) return null
    val seq = row.seq ?: Long.MAX_VALUE
    val superseded = model.rows.any { candidate ->
        (candidate.seq ?: 0L) > seq && (candidate.role == "user" || candidate.kind == "room.continued")
    }
    return if (superseded) null else target
}

@Composable
private fun PresenceStrip(model: RoomScreenModel) {
    if (!model.running && model.presence.isEmpty()) return
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 16.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (model.presence.isEmpty()) {
                val emptyLabel = when {
                    model.room.state == "blocked" || model.driver?.blocked == true -> "Attention needed"
                    model.driver?.working == true -> "Room working…"
                    else -> "Room active…"
                }
                if (emptyLabel == "Attention needed") {
                    Box(Modifier.size(7.dp).clip(CircleShape).background(Theme.error))
                } else {
                    Blocks()
                }
                Text(
                    emptyLabel,
                    style = Theme.monoLabel.copy(color = if (emptyLabel == "Attention needed") Theme.error else Theme.accent),
                    modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                )
            } else {
                for ((index, entry) in model.presence.withIndex()) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
                    ) {
                        Box(
                            Modifier
                                .size(6.dp)
                                .clip(CircleShape)
                                .background(RoomColors.member(entry.speaker?.colorIndex)),
                        )
                        Text(
                            entry.label ?: listOfNotNull(
                                entry.speaker?.displayName ?: entry.memberId,
                                entry.status,
                                entry.tool,
                            ).joinToString(" · "),
                            style = Theme.monoLabel.copy(color = if (index == 0) Theme.accent else Theme.textDim),
                            maxLines = 1,
                        )
                    }
                }
            }
        }
        Hairline()
    }
}

@Composable
private fun RoomTranscript(
    model: RoomScreenModel,
    copy: (String) -> Unit,
    modifier: Modifier = Modifier,
    bottomInset: androidx.compose.ui.unit.Dp = 0.dp,
) {
    val state = rememberLazyListState()
    var positionedAtEnd by remember(model.roomId) { mutableStateOf(false) }
    val rows = model.rows

    val focusManager = LocalFocusManager.current
    val keyboard = LocalSoftwareKeyboardController.current
    LaunchedEffect(state) {
        state.interactionSource.interactions.collect { interaction ->
            if (interaction is DragInteraction.Start) {
                focusManager.clearFocus()
                keyboard?.hide()
            }
        }
    }

    LaunchedEffect(model.opening, rows.size) {
        if (!model.opening && rows.isNotEmpty() && !positionedAtEnd) {
            state.scrollToItem(rows.size)
            positionedAtEnd = true
        }
    }
    LaunchedEffect(rows.lastOrNull()?.id, model.typingIndicators.size, model.running) {
        if ((model.running || model.typingIndicators.isNotEmpty()) && positionedAtEnd && rows.isNotEmpty()) {
            state.animateScrollToItem(rows.size + model.typingIndicators.size)
        }
    }
    LaunchedEffect(state.firstVisibleItemIndex, state.firstVisibleItemScrollOffset) {
        if (positionedAtEnd && state.firstVisibleItemIndex == 0 && state.firstVisibleItemScrollOffset < 40) {
            model.loadOlder()
        }
    }

    LazyColumn(
        state = state,
        modifier = modifier.fillMaxWidth(),
        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 18.dp, bottom = 18.dp + bottomInset),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        if (model.hasOlder || model.loadingOlder) {
            item(key = "older") {
                if (model.loadingOlder) LoadingLabel("Loading earlier room history…")
                else Text(
                    "Earlier history",
                    style = Theme.monoLabel.copy(color = Theme.textFaint),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        if (model.opening) {
            item(key = "opening") { LoadingLabel("Opening room…") }
        } else if (rows.isEmpty()) {
            item(key = "empty") {
                Text(
                    "No messages yet. Mention someone with @, or write to everyone.",
                    style = Theme.body.copy(fontSize = 14.sp, color = Theme.textFaint),
                )
            }
        } else {
            val cleanMode = model.context?.routing == "auto" ||
                model.context?.purpose?.contains("group chat", ignoreCase = true) == true
            val displayRows = if (cleanMode) {
                rows.filterNot { row ->
                    row.role == "system" &&
                        row.tone != "error" &&
                        row.continueDiscussion == null &&
                        (row.kind == "room.round" || row.kind == "room.activity" || row.kind == "room.routed" || row.kind == "room.context_set" || row.tone == "round")
                }
            } else {
                rows
            }
            items(displayRows, key = { it.id ?: it.eventId ?: "seq-${it.seq}" }) { row ->
                RoomTranscriptRowView(row, model, copy)
            }
        }
        items(model.typingIndicators, key = { it.key }) { indicator ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            ) {
                Box(
                    Modifier
                        .size(7.dp)
                        .clip(CircleShape)
                        .background(RoomColors.member(indicator.colorIndex)),
                )
                Text(
                    indicator.label,
                    style = Theme.monoLabel.copy(color = Theme.textFaint),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        item(key = "room-end") { Box(Modifier.fillMaxWidth().heightIn(min = 1.dp)) }
    }
}

@Composable
private fun RoomTranscriptRowView(row: RoomTranscriptRow, model: RoomScreenModel, copy: (String) -> Unit) {
    when (row.role) {
        "user" -> RoomUserRow(row)
        "assistant" -> {
            val approval = RoomApproval.parse(row)
            when {
                approval != null -> RoomApprovalCard(approval, model)
                row.toolCalls.orEmpty().any { it.function?.name == "hermes_prompt_approval" } -> Text(
                    "This approval request could not be read.",
                    style = Theme.body.copy(fontSize = 13.sp, color = Theme.error),
                )
                else -> RoomMemberRow(row, copy)
            }
        }
        "system" -> if (row.tone == "round" || row.kind == "room.round") RoundSeparator(row) else RoomSystemRow(row, model)
        else -> RoomSystemRow(row, model)
    }
}

@Composable
private fun RoomAttachmentItem(attachment: JsonObject) {
    val mediaUrl = attachment["mediaUrl"]?.jsonPrimitive?.contentOrNull
    val ref = mediaUrl?.let { MediaRef.parse(it) }
    if (ref != null) {
        MediaBlock(MarkdownBlock.Media(ref.name, ref, ref.isImage))
    } else {
        val name = attachment["filename"]?.jsonPrimitive?.contentOrNull
            ?: attachment["name"]?.jsonPrimitive?.contentOrNull
            ?: "attachment"
        Text("📎 $name", style = Theme.monoLabel)
    }
}

@Composable
private fun RoomUserRow(row: RoomTranscriptRow) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("›", style = Theme.body.copy(fontFamily = Theme.mono, color = Theme.accent))
        Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
            if (!row.content.isNullOrEmpty()) {
                SelectionContainer { Text(row.content.orEmpty(), style = Theme.body) }
            }
            for (attachment in row.attachments.orEmpty()) {
                RoomAttachmentItem(attachment)
            }
        }
    }
}

@Composable
private fun RoomMemberRow(row: RoomTranscriptRow, copy: (String) -> Unit) {
    val speaker = row.speaker
    val name = speaker?.displayName ?: speaker?.handle ?: speaker?.memberId ?: "Room member"
    val color = RoomColors.member(speaker?.colorIndex)
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Box(Modifier.size(7.dp).clip(CircleShape).background(color))
            Text(name, style = Theme.monoLabel.copy(color = color, fontWeight = FontWeight.SemiBold))
            row.roundIndex?.let {
                Text("round ${it + 1}", style = Theme.monoLabel.copy(color = Theme.textFaint))
            }
        }
        if (!row.content.isNullOrEmpty()) {
            MarkdownView(row.content.orEmpty(), copy)
            InterfrangeAction(onClick = { copy(row.content.orEmpty()) }, tint = Theme.textDim) {
                Text("Copy reply", style = Theme.monoLabel)
            }
        }
        for (attachment in row.attachments.orEmpty()) {
            RoomAttachmentItem(attachment)
        }
        val tools = row.toolRecords.orEmpty().mapNotNull { it.name }.filter { it.isNotEmpty() }
        if (tools.isNotEmpty()) {
            val omitted = row.toolsOmitted?.takeIf { it > 0 }?.let { " · $it omitted" }.orEmpty()
            Text(
                "Used ${tools.distinct().joinToString(" · ")}$omitted",
                style = Theme.monoLabel.copy(color = Theme.textFaint),
            )
        }
    }
}

/** The room-system idiom mirrors ChatView's machinery row: one dim line, detail behind expansion. */
@Composable
private fun RoomSystemRow(row: RoomTranscriptRow, model: RoomScreenModel) {
    var expanded by remember(row.id) { mutableStateOf(false) }
    val expandable = !row.detail.isNullOrEmpty()
    val isError = row.tone == "error"
    val summaryColor = if (isError) Theme.error else if (row.tone == "routing") Theme.accent else Theme.textDim
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        InterfrangeAction(
            onClick = { expanded = !expanded },
            tint = summaryColor,
            enabled = expandable,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (expandable) Text(if (expanded) "▾" else "▸", style = Theme.monoLabel)
                Text(
                    row.summary ?: row.kind?.replace('.', ' ') ?: "Room notice",
                    style = Theme.monoLabel.copy(color = summaryColor),
                    modifier = Modifier.semantics { contentDescription = "Room notice: ${row.summary.orEmpty()}" },
                )
            }
        }
        if (expanded && expandable) {
            SelectionContainer {
                Text(
                    row.detail.orEmpty(),
                    style = Theme.monoLabel.copy(color = Theme.textFaint),
                    modifier = Modifier.padding(start = 12.dp),
                )
            }
        }
        val retry = row.retry
        val continuation = row.continueDiscussion
        if (retry != null || continuation != null) {
            Row(Modifier.padding(start = 12.dp), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
                if (retry != null) RoomRetryAction(retry, model)
                if (continuation != null) RoomContinueAction(continuation, model)
            }
        }
    }
}

@Composable
private fun RoomRetryAction(retry: RoomRetry, model: RoomScreenModel) {
    val taskId = retry.taskId.orEmpty()
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        if (taskId in model.retryingTasks) Blocks()
        InterfrangeAction(
            onClick = { model.retry(retry) },
            enabled = taskId.isNotEmpty() && taskId !in model.retryingTasks,
        ) {
            Text(if (taskId in model.retryingTasks) "Retrying…" else "Retry", style = Theme.monoLabel)
        }
    }
}

@Composable
private fun RoomContinueAction(target: RoomContinueDiscussion, model: RoomScreenModel) {
    val id = target.discussionEventId.orEmpty()
    if (id in model.continuedDiscussions) return
    InterfrangeAction(
        onClick = { model.continueDiscussion(target) },
        enabled = id.isNotEmpty() && id !in model.continuingDiscussions && !model.running,
    ) {
        Text(if (id in model.continuingDiscussions) "Continuing…" else "Continue discussion", style = Theme.monoLabel)
    }
}

@Composable
private fun RoundSeparator(row: RoomTranscriptRow) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.weight(1f).height(1.dp).background(Theme.border))
        Text(row.summary ?: "Round", style = Theme.monoLabel.copy(color = Theme.textFaint))
        Box(Modifier.weight(1f).height(1.dp).background(Theme.border))
    }
}

@Composable
private fun RoomApprovalCard(approval: RoomApproval, model: RoomScreenModel) {
    val prompt = approval.prompt
    Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
        Hairline()
        Text(
            "APPROVAL" + (approval.speaker?.displayName?.let { " · $it" } ?: ""),
            style = Theme.monoLabel.copy(color = Theme.accent),
        )
        Text(prompt.question, style = Theme.body.copy(color = Theme.textBright))
        if (prompt.detail.isNotEmpty()) {
            SelectionContainer { Text(prompt.detail, style = Theme.monoLabel) }
        }
        val answer = model.approvalAnswers[prompt.promptId]
        if (answer != null) {
            Text(answer, style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
        } else {
            val busy = prompt.promptId in model.respondingApprovals
            Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                for (choice in prompt.choices) {
                    InterfrangeAction(
                        onClick = { model.approve(approval, choice.value) },
                        enabled = !busy,
                    ) {
                        Text(choice.label, style = Theme.body.copy(fontSize = 15.sp))
                    }
                }
            }
        }
        model.approvalErrors[prompt.promptId]?.let {
            Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.error))
        }
        Hairline()
    }
}

private data class MentionTarget(val handle: String, val detail: String)

private data class MentionContext(val start: Int, val end: Int, val query: String)

private fun activeMention(value: TextFieldValue): MentionContext? {
    if (value.selection.start != value.selection.end) return null
    val cursor = value.selection.end.coerceIn(0, value.text.length)
    val beforeCursor = value.text.substring(0, cursor)
    val at = beforeCursor.lastIndexOf('@')
    if (at < 0) return null
    if (at > 0 && !beforeCursor[at - 1].isWhitespace()) return null
    val query = beforeCursor.substring(at + 1)
    if (query.length > 48 || query.any { it.isWhitespace() }) return null
    return MentionContext(at, cursor, query)
}

private fun completeMention(value: TextFieldValue, context: MentionContext, target: MentionTarget): TextFieldValue {
    val replacement = "@${target.handle} "
    val prefix = value.text.substring(0, context.start)
    val suffix = value.text.substring(context.end)
    val merged = prefix + replacement + suffix
    val cursor = (prefix + replacement).length
    return TextFieldValue(merged, selection = TextRange(cursor))
}

@Composable
private fun RoomComposer(model: RoomScreenModel, copying: Boolean) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val ioScope = rememberCoroutineScope()
    val attachLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        if (uris.isEmpty()) return@rememberLauncherForActivityResult
        ioScope.launch {
            for (uri in uris) {
                val item = withContext(Dispatchers.IO) {
                    runCatching {
                        val cr = context.contentResolver
                        val mime = cr.getType(uri) ?: "application/octet-stream"
                        var name = uri.lastPathSegment?.substringAfterLast('/') ?: "attachment"
                        cr.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { c ->
                            if (c.moveToFirst()) {
                                val idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                                if (idx >= 0) {
                                    val found = c.getString(idx)
                                    if (!found.isNullOrBlank()) name = found
                                }
                            }
                        }
                        val bytes = cr.openInputStream(uri)?.use { it.readBytes() } ?: return@runCatching null
                        Triple(name, mime, bytes)
                    }.getOrNull()
                }
                if (item != null) {
                    model.addAttachment(item.first, item.second, item.third)
                }
            }
        }
    }
    var field by remember(model.roomId) { mutableStateOf(TextFieldValue(model.draft)) }
    LaunchedEffect(model.draft) {
        if (model.draft != field.text) {
            field = TextFieldValue(model.draft, selection = TextRange(model.draft.length))
        }
    }

    val memberTargets = model.room.members.orEmpty().mapNotNull { member ->
        val handle = member.handle ?: member.profile ?: member.memberId ?: return@mapNotNull null
        MentionTarget(handle, member.displayName ?: member.profile ?: handle)
    }
    val pseudoTargets = listOf(
        MentionTarget("all", "everyone in the room"),
        MentionTarget("everyone", "everyone in the room"),
    )
    val targets = memberTargets + pseudoTargets
    val mention = activeMention(field)
    val suggestions = mention?.let { context ->
        targets.filter {
            it.handle.contains(context.query, ignoreCase = true) ||
                it.detail.contains(context.query, ignoreCase = true)
        }.take(8)
    }.orEmpty()

    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 7.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        model.error?.let {
            Text(
                it,
                style = Theme.body.copy(fontSize = 13.sp, color = Theme.error),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        Row(
            Modifier.fillMaxWidth().padding(bottom = 4.dp),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                app.frange.kit.RoomCadenceQueue.addressingLabel(
                    draft = model.draft,
                    members = model.room.members.orEmpty(),
                    routing = model.context?.routing,
                    leadMemberId = model.context?.leadMemberId,
                ),
                style = Theme.monoLabel.copy(color = Theme.textFaint),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (suggestions.isNotEmpty() && mention != null) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(4.dp))
                    .background(Theme.raised)
                    .drawBehind {
                        val stroke = 1.dp.toPx()
                        drawRect(Theme.border, style = androidx.compose.ui.graphics.drawscope.Stroke(stroke))
                    }
                    .padding(vertical = 4.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                for (target in suggestions) {
                    InterfrangeAction(
                        onClick = {
                            val completed = completeMention(field, mention, target)
                            field = completed
                            model.draft = completed.text
                        },
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Row(
                            Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 3.dp),
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("@${target.handle}", style = Theme.monoLabel.copy(color = Theme.accent))
                            Text(target.detail, style = Theme.monoLabel, maxLines = 1, overflow = TextOverflow.Ellipsis)
                        }
                    }
                }
            }
        }
        if (model.pendingAttachments.isNotEmpty()) {
            Row(
                Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                for (att in model.pendingAttachments) {
                    Row(
                        Modifier
                            .clip(RoundedCornerShape(4.dp))
                            .background(Theme.raised)
                            .drawBehind {
                                val stroke = 1.dp.toPx()
                                drawRect(Theme.border, style = androidx.compose.ui.graphics.drawscope.Stroke(stroke))
                            }
                            .padding(horizontal = 8.dp, vertical = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            "${att.name} · ${att.sizeLabel}",
                            style = Theme.monoLabel.copy(color = Theme.text),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        InterfrangeAction(
                            onClick = { model.removeAttachment(att.id) },
                        ) {
                            Text("×", style = Theme.monoLabel.copy(color = Theme.textFaint))
                        }
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
            Text("›", style = Theme.body.copy(fontFamily = Theme.mono, color = Theme.accent))
            Box(Modifier.weight(1f)) {
                if (field.text.isEmpty()) {
                    Text(
                        "Message ${model.room.name ?: "room"}",
                        style = Theme.body.copy(color = Theme.textFaint),
                    )
                }
                BasicTextField(
                    value = field,
                    onValueChange = {
                        field = it
                        model.draft = it.text
                    },
                    modifier = Modifier.fillMaxWidth().heightIn(max = 150.dp),
                    textStyle = Theme.body,
                    cursorBrush = SolidColor(Theme.accent),
                )
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            InterfrangeAction(
                onClick = { attachLauncher.launch(arrayOf("*/*")) },
                enabled = !model.sending && !model.opening && model.room.state != "disbanded",
            ) {
                Text("+ attach", style = Theme.monoLabel.copy(color = Theme.accent))
            }
            Text(
                "@ to mention · images & files",
                style = Theme.monoLabel.copy(color = Theme.textFaint),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (copying) Text("Copied", style = Theme.monoLabel)
            if (model.sending) Blocks()
            InterfrangeIconAction(
                icon = R.drawable.ic_send,
                label = "Send to room",
                onClick = model::send,
                tint = Theme.accent,
                enabled = !model.sending && !model.opening && (field.text.isNotBlank() || model.pendingAttachments.isNotEmpty()) && model.room.state != "disbanded",
            )
        }
    }
}
