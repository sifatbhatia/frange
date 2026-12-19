@file:OptIn(
    androidx.compose.material3.ExperimentalMaterial3Api::class,
    androidx.compose.foundation.ExperimentalFoundationApi::class,
    androidx.compose.foundation.layout.ExperimentalLayoutApi::class,
)

package app.frange.ui

import android.Manifest
import android.app.Activity
import android.content.ContextWrapper
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.content.ReceiveContentListener
import androidx.compose.foundation.content.TransferableContent
import androidx.compose.foundation.content.consume
import androidx.compose.foundation.content.contentReceiver
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.DragInteraction
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.tween
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import app.frange.RunService
import app.frange.bridge.Connection
import app.frange.kit.ChatItem
import app.frange.mobile.R
import app.frange.kit.ModelChoice
import app.frange.kit.ModelNames
import app.frange.kit.ModelProvider
import app.frange.kit.ReasoningEffort
import app.frange.kit.Prompt
import app.frange.kit.Work
import app.frange.store.Attachment
import app.frange.store.ChatModel
import app.frange.store.SettingsModel
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

@Composable
fun ChatView(model: ChatModel, settings: SettingsModel, attachmentRequest: String? = null) {
    val terminalUrl = model.terminalUrl
    if (terminalUrl != null) {
        AndroidView(
            modifier = Modifier.fillMaxSize().imePadding(),
            factory = { context -> WebView(context).apply {
                setBackgroundColor(android.graphics.Color.rgb(16, 16, 16))
                this.settings.javaScriptEnabled = true
                this.settings.allowFileAccess = false
                this.settings.allowContentAccess = false
                webViewClient = object : WebViewClient() {
                    override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = true
                }
                loadUrl(terminalUrl)
            } },
        )
        return
    }
    val clipboard = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    var copying by remember { mutableStateOf(false) }
    var addingAttachment by remember { mutableStateOf(false) }
    val context = LocalContext.current

    // Remembered so transcript rows can skip recomposition while an unrelated row streams.
    val copy: (String) -> Unit = remember(clipboard, settings, scope) {
        { text ->
            clipboard.setText(AnnotatedString(text))
            settings.play(SettingsModel.Sound.Copy)
            copying = true
            scope.launch {
                delay(1000)
                copying = false
            }
        }
    }

    suspend fun readAttachment(uri: Uri) {
        addingAttachment = true
        try {
            val attachment = withContext(Dispatchers.IO) {
                val resolver = context.contentResolver
                val name = runCatching {
                    resolver.query(uri, arrayOf(android.provider.OpenableColumns.DISPLAY_NAME), null, null, null)
                        ?.use { c -> if (c.moveToFirst()) c.getString(0) else null }
                }.getOrNull() ?: uri.lastPathSegment ?: "file"
                val mime = resolver.getType(uri) ?: "application/octet-stream"
                val data = resolver.openInputStream(uri)?.use { stream ->
                    val out = java.io.ByteArrayOutputStream()
                    val buffer = ByteArray(256 * 1024)
                    while (true) {
                        val read = stream.read(buffer)
                        if (read < 0) break
                        out.write(buffer, 0, read)
                    }
                    out.toByteArray()
                } ?: throw app.frange.bridge.BridgeFailure.EmptyFile()
                if (mime.startsWith("image/")) {
                    val prepared = app.frange.kit.ImagePrep.prepare(resolver, uri, name, mime, data)
                    Attachment.make(prepared.name, prepared.mime, prepared.data)
                } else {
                    Attachment.make(name, mime, data)
                }
            }
            model.add(attachment)
        } catch (e: Exception) {
            model.error = app.frange.bridge.BridgeFailure.friendly(e, model.bridgeHost)
        } finally {
            addingAttachment = false
        }
    }

    fun addUri(uri: Uri) {
        if (model.isRunning) {
            model.error = "Files can be sent once the reply has finished."
        } else {
            scope.launch { readAttachment(uri) }
        }
    }

    /** Files/pasted content arriving through the keyboard or a drop. Text is left for the field to consume. */
    val contentReceiver = remember {
        object : ReceiveContentListener {
            override fun onReceive(content: TransferableContent): TransferableContent? {
                var remaining: TransferableContent? = content
                val clip = content.clipEntry.clipData
                for (i in 0 until clip.itemCount) {
                    val uri = clip.getItemAt(i).uri
                    if (uri != null) {
                        addUri(uri)
                        remaining = remaining?.consume { it.uri == uri }
                    }
                }
                return remaining
            }
        }
    }

    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(Attachment.MAX_COUNT)) { uris ->
        scope.launch {
            for (uri in uris.take((Attachment.MAX_COUNT - model.attachments.size).coerceAtLeast(0))) {
                readAttachment(uri)
            }
        }
    }
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        scope.launch {
            for (uri in uris.take((Attachment.MAX_COUNT - model.attachments.size).coerceAtLeast(0))) {
                readAttachment(uri)
            }
        }
    }

    var pickerOpened by androidx.compose.runtime.saveable.rememberSaveable { mutableStateOf(false) }
    LaunchedEffect(attachmentRequest) {
        if (!pickerOpened && !model.isRunning) {
            pickerOpened = true
            when (attachmentRequest) {
                "photos" -> photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
                "files" -> filePicker.launch(arrayOf("*/*"))
            }
        }
    }

    LaunchedEffect(model.draft) { model.completeSlash(model.draft) }

    var dropping by remember { mutableStateOf(false) }
    val activity = remember(context) { context.findActivity() }
    Box(
        Modifier
            .fillMaxSize()
            .background(Theme.canvas)
            .dragAndDropTarget(
                shouldStartDragAndDrop = { event -> event.toAndroidDragEvent().clipDescription != null },
                target = object : DragAndDropTarget {
                    override fun onStarted(event: DragAndDropEvent) { dropping = true }
                    override fun onEnded(event: DragAndDropEvent) { dropping = false }
                    override fun onDrop(event: DragAndDropEvent): Boolean {
                        val drag = event.toAndroidDragEvent()
                        val clip = drag.clipData ?: return false
                        val uris = mutableListOf<Uri>()
                        var handled = false
                        for (i in 0 until clip.itemCount) {
                            val item = clip.getItemAt(i)
                            val uri = item.uri
                            val text = item.text
                            when {
                                uri != null -> { handled = true; uris += uri }
                                text != null -> { handled = true; model.draft += text }
                            }
                        }
                        if (uris.isEmpty()) return handled
                        if (model.isRunning) {
                            model.error = "Files can be sent once the reply has finished."
                            return true
                        }
                        // Another app's content URIs are readable only while these permissions are held,
                        // so release them after the reads finish, not when the drop returns.
                        val perms = activity?.requestDragAndDropPermissions(drag)
                        scope.launch {
                            try {
                                for (uri in uris) readAttachment(uri)
                            } finally {
                                perms?.release()
                            }
                        }
                        return true
                    }
                },
            ),
    ) {
        val density = LocalDensity.current
        var composerHeight by remember { mutableStateOf(0.dp) }
        Box(Modifier.fillMaxSize().imePadding()) {
            Transcript(model, copy, Modifier.fillMaxSize(), composerHeight)
            Column(Modifier.align(Alignment.BottomCenter)
                .onSizeChanged { composerHeight = with(density) { it.height.toDp() } }
                .background(Theme.sidebar)) {
                Hairline()
                Composer(
                model = model,
                copying = copying,
                addingAttachment = addingAttachment,
                onPhoto = { photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo)) },
                onFile = { filePicker.launch(arrayOf("*/*")) },
                onContent = contentReceiver,
                )
            }
            if (model.connection == Connection.Reconnecting) {
                Text(
                    "Reconnecting…",
                    style = Theme.monoLabel.copy(color = Theme.textDim),
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .padding(top = 10.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .background(Theme.raised)
                        .padding(horizontal = 12.dp, vertical = 5.dp),
                )
            }
        }
        if (dropping) {
            Box(
                Modifier
                    .matchParentSize()
                    .padding(10.dp)
                    .background(Theme.canvas.copy(alpha = 0.92f))
                    .drawBehind {
                        drawRect(Theme.accent, style = androidx.compose.ui.graphics.drawscope.Stroke(1.dp.toPx()))
                    },
                contentAlignment = Alignment.Center,
            ) {
                Text("Drop to attach", style = Theme.monoLabel.copy(color = Theme.accent))
            }
        }
    }

    if (model.showModels) {
        ModelPickerSheet(model)
    }
}

private tailrec fun android.content.Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

@Composable
private fun Transcript(model: ChatModel, copy: (String) -> Unit, modifier: Modifier = Modifier, bottomInset: androidx.compose.ui.unit.Dp = 0.dp) {
    val state = rememberLazyListState()
    // Read the mutation tick so mutations recompose this list.
    @Suppress("UNUSED_EXPRESSION") model.transcriptTick
    val items = remember(model.transcript, model.transcriptTick) { model.transcript.items.takeLast(200) }

    // Hide the keyboard when the USER starts dragging; programmatic scrolls don't reach this.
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

    // Streaming pins to the end only while the user is already there: scrolling up to read
    // must never be yanked back down by arriving tokens. The end spacer being fully visible
    // (within a small slack) is what "at the bottom" means here.
    fun nearBottom(): Boolean {
        val info = state.layoutInfo
        val last = info.visibleItemsInfo.lastOrNull() ?: return true
        return last.index >= info.totalItemsCount - 1 &&
            last.offset + last.size <= info.viewportEndOffset + 48
    }

    LaunchedEffect(items.lastOrNull()?.id, model.isRunning) {
        if (!model.isRunning || items.isEmpty()) return@LaunchedEffect
        // The user's own just-sent message snaps to the end wherever they were reading —
        // sending is an explicit jump to the reply. Anything else (stream start, work folds)
        // only pins when they were already at the bottom.
        val justSent = items.lastOrNull()?.content is ChatItem.Content.User
        if (justSent || nearBottom()) state.animateScrollToItem(items.size)
    }
    LaunchedEffect(model.transcriptTick) {
        if (model.isRunning && nearBottom()) state.scrollToItem(items.size)
    }

    LazyColumn(
        state = state,
        modifier = modifier.fillMaxWidth(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(start = 20.dp, end = 20.dp, top = 18.dp, bottom = 18.dp + bottomInset),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        if (model.opening) {
            item { LoadingLabel("Opening conversation…") }
        } else if (items.isEmpty()) {
            item(key = "transcript-empty") {
                Column(
                    Modifier
                        .fillParentMaxSize()
                        .padding(horizontal = 20.dp, vertical = 24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        if (model.selection == null) "Start a conversation" else "No messages yet",
                        style = Theme.body.copy(fontSize = 18.sp, color = Theme.textBright),
                    )
                    Text(
                        if (model.selection == null) {
                            "Send a message below to talk with Hermes."
                        } else {
                            "Your messages will appear here."
                        },
                        style = Theme.monoLabel.copy(color = Theme.textDim),
                    )
                }
            }
        } else {
            items(items, key = { it.id }) { item ->
                TranscriptRow(item, model, copy)
            }
            item(key = "transcript-end") {
                Box(Modifier.fillMaxWidth().heightIn(min = 1.dp))
            }
        }
    }
}

@Composable
private fun TranscriptRow(item: ChatItem, model: ChatModel, copy: (String) -> Unit) {
    when (val content = item.content) {
        is ChatItem.Content.User -> Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text("›", style = Theme.body.copy(fontFamily = Theme.mono, color = Theme.accent))
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                if (content.text.isNotEmpty()) {
                    SelectionContainer { Text(content.text, style = Theme.body) }
                }
                if (content.media.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        MessageMedia(content.media)
                    }
                }
                if (content.files.isNotEmpty()) {
                    Row(
                        modifier = Modifier.horizontalScroll(rememberScrollState()),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        for (file in content.files) {
                            SentAttachmentCard(file)
                        }
                    }
                }
                if (content.reactions.isNotEmpty()) {
                    Text(content.reactions.joinToString(" "), style = Theme.body, modifier = Modifier.semantics { contentDescription = "Hermes reacted ${content.reactions.joinToString(" ")}" })
                }
            }
        }
        is ChatItem.Content.Assistant -> {
            if (content.text.isNotEmpty() || content.streaming) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    MarkdownView(content.text, copy, live = content.streaming)
                    // Fixed-height footer: the row is reserved for the bubble's whole life, so the
                    // streaming pulse and the copy action fade through each other without a pixel
                    // of layout shift when the reply starts or finishes.
                    Crossfade(
                        targetState = content.streaming,
                        animationSpec = tween(500),
                        modifier = Modifier.fillMaxWidth().height(28.dp),
                    ) { streaming ->
                        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.CenterStart) {
                            if (streaming) {
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    Blocks()
                                    Text("Reply arriving…", style = Theme.monoLabel.copy(color = Theme.textFaint))
                                }
                            } else {
                                InterfrangeAction(onClick = { copy(content.text) }, tint = Theme.textDim) {
                                    Text("Copy reply", style = Theme.monoLabel)
                                }
                            }
                        }
                    }
                }
            }
        }
        is ChatItem.Content.WorkItem -> WorkFold(content.work, copy, model::toolOutput)
        is ChatItem.Content.Note -> SelectionContainer {
            Text(content.text, style = Theme.body.copy(fontSize = 15.sp, color = if (content.isError) Theme.error else Theme.textDim))
        }
        is ChatItem.Content.PromptItem -> PromptCard(content.prompt, model)
        is ChatItem.Content.ActivityItem -> ActivityCardView(content.content, model::sendGeneratedPrompt, copy)
        is ChatItem.Content.BrowserLiveItem -> BrowserLiveCard(content.content, model.bridgeClient)
        is ChatItem.Content.SystemItem -> SystemRow(content)
    }
}

/** A machinery notice: one dim mono line; the raw payload stays behind the expand arrow. */
@Composable
private fun SystemRow(content: ChatItem.Content.SystemItem) {
    var expanded by remember { mutableStateOf(false) }
    val expandable = content.detail.isNotEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        InterfrangeAction(
            onClick = { expanded = !expanded },
            tint = Theme.textDim,
            enabled = expandable,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (expandable) Text(if (expanded) "▾" else "▸", style = Theme.monoLabel)
                Text(
                    content.summary,
                    style = Theme.monoLabel,
                    modifier = Modifier.semantics { contentDescription = "System notice: ${content.summary}" },
                )
            }
        }
        if (expanded && expandable) {
            SelectionContainer {
                Text(
                    content.detail,
                    style = Theme.monoLabel.copy(color = Theme.textFaint),
                    modifier = Modifier.padding(start = 12.dp),
                )
            }
        }
    }
}

@Composable
private fun SentAttachmentCard(filename: String) {
    val ext = filename.substringAfterLast('.', "").lowercase()
    val badge = when (ext) {
        "png", "jpg", "jpeg", "gif", "webp", "heic", "avif", "bmp", "svg" -> "IMG"
        "mp4", "mov", "webm", "mkv", "m4v" -> "VID"
        "mp3", "wav", "m4a", "ogg", "flac" -> "AUD"
        "pdf" -> "PDF"
        "zip", "tar", "gz", "7z", "rar" -> "ZIP"
        "json", "yaml", "yml", "xml", "csv", "ts", "tsx", "js", "py", "cs", "kt", "swift", "rs", "go", "md" -> "CODE"
        else -> "FILE"
    }
    Row(
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(Theme.raised)
            .border(1.dp, Theme.border, RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(4.dp))
                .background(Theme.sidebar)
                .border(1.dp, Theme.border, RoundedCornerShape(4.dp))
                .padding(horizontal = 5.dp, vertical = 2.dp),
        ) {
            Text(badge, style = Theme.monoLabel.copy(fontSize = 10.sp, color = Theme.accent))
        }
        Text(
            filename,
            style = Theme.monoLabel.copy(color = Theme.textBright),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.widthIn(max = 190.dp),
        )
    }
}

@Composable
private fun WorkFold(work: Work, copy: (String) -> Unit, loadOutput: suspend (String) -> String?) {
    var expanded by remember { mutableStateOf(false) }
    var kaomojiIdx by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    LaunchedEffect(work.live, work.liveStatus) {
        if (!work.live) return@LaunchedEffect
        if (!work.liveStatus.isNullOrBlank()) {
            kotlinx.coroutines.delay(5000)
        }
        while (work.live) {
            kotlinx.coroutines.delay(2600)
            kaomojiIdx = (kaomojiIdx + 1) % Work.KAOMOJI_FRAMES.size
        }
    }
    val headerLabel = if (work.live) {
        work.liveStatus?.takeIf { it.isNotBlank() } ?: Work.KAOMOJI_FRAMES[kaomojiIdx]
    } else {
        work.label
    }
    if (work.entries.isEmpty()) {
        LoadingLabel(headerLabel)
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Hairline()
        InterfrangeAction(onClick = { expanded = !expanded }, tint = Theme.textDim) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (work.live) Blocks()
                Text(if (expanded) "▾" else "▸", style = Theme.monoLabel)
                Text(headerLabel, style = Theme.monoLabel)
            }
        }
        if (expanded) {
            Column(verticalArrangement = Arrangement.spacedBy(5.dp), modifier = Modifier.padding(start = 12.dp)) {
                for (entry in work.entries) {
                    when (val kind = entry.kind) {
                        Work.Entry.Kind.Reasoning -> MarkdownView(entry.text, copy, live = work.live)
                        is Work.Entry.Kind.Tool -> ToolWorkEntry(entry, kind.name, loadOutput)
                    }
                }
            }
        }
    }
}

@Composable
private fun ToolWorkEntry(entry: Work.Entry, name: String, loadOutput: suspend (String) -> String?) {
    var expanded by remember(entry.id) { mutableStateOf(false) }
    var showAll by remember(entry.id) { mutableStateOf(false) }
    var fetched by remember(entry.id) { mutableStateOf<String?>(null) }
    // Reopened threads leave long tool output on the bridge; it loads the first time the entry opens.
    LaunchedEffect(entry.id, expanded) {
        if (expanded && entry.pending && entry.result.isNullOrEmpty() && fetched == null) fetched = loadOutput(entry.id) ?: ""
    }
    val output = entry.result?.takeIf { it.isNotEmpty() } ?: fetched.orEmpty()
    val loading = expanded && entry.pending && entry.result.isNullOrEmpty() && fetched == null
    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
        InterfrangeAction(onClick = { expanded = !expanded }, tint = Theme.textBright) {
            Text("${if (expanded) "▾" else "▸"} ${name.removePrefix("hermes_")}", style = Theme.monoLabel)
        }
        if (expanded) {
            if (entry.text.isNotEmpty()) SelectionContainer {
                Text(entry.text, style = Theme.monoLabel, maxLines = if (showAll) Int.MAX_VALUE else 8)
            }
            if (loading) Text("Loading output…", style = Theme.monoLabel.copy(color = Theme.textFaint))
            if (output.isNotEmpty()) SelectionContainer {
                Text(output, style = Theme.monoLabel, maxLines = if (showAll) Int.MAX_VALUE else 8)
            }
            if (entry.text.length > 600 || output.length > 600 || entry.text.count { it == '\n' } > 7 || output.count { it == '\n' } > 7) {
                InterfrangeAction(onClick = { showAll = !showAll }, tint = Theme.accent) {
                    Text(if (showAll) "Show less" else "Show full details", style = Theme.monoLabel)
                }
            }
        }
    }
}

@Composable
private fun PromptCard(prompt: Prompt, model: ChatModel) {
    var response by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
        Hairline()
        Text(
            if (prompt.kind == Prompt.Kind.Approval) "APPROVAL" else "QUESTION",
            style = Theme.monoLabel.copy(color = Theme.accent),
        )
        Text(prompt.question, style = Theme.body.copy(color = Theme.textBright))
        if (prompt.detail.isNotEmpty()) {
            SelectionContainer { Text(prompt.detail, style = Theme.monoLabel) }
        }
        val answer = prompt.answer
        if (answer != null) {
            Text(answer, style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
        } else {
            val busy = prompt.promptId in model.responding
            Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                for (choice in prompt.choices) {
                    InterfrangeAction(onClick = { model.respond(prompt, choice.value) }, enabled = !busy) {
                        Text(choice.label, style = Theme.body.copy(fontSize = 15.sp))
                    }
                }
                if (prompt.kind == Prompt.Kind.Clarify) {
                    InterfrangeField(value = response, onValueChange = { response = it }, placeholder = "Your answer")
                    InterfrangeAction(
                        onClick = { model.respond(prompt, response) },
                        enabled = !busy && response.isNotBlank(),
                    ) {
                        Text("Answer", style = Theme.body.copy(fontSize = 15.sp))
                    }
                }
            }
        }
        model.promptErrors[prompt.promptId]?.let {
            Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.error))
        }
        Hairline()
    }
}

@Composable
fun InterfrangeField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    singleLine: Boolean = true,
    keyboardOptions: KeyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None),
    keyboardActions: KeyboardActions = KeyboardActions.Default,
) {
    BasicTextField(
        value = value,
        onValueChange = onValueChange,
        modifier = modifier
            .fillMaxWidth()
            .background(Theme.bg)
            .drawBehind {
                val stroke = 1.dp.toPx()
                drawRect(Theme.border, style = androidx.compose.ui.graphics.drawscope.Stroke(stroke))
            }
            .padding(horizontal = 10.dp, vertical = 8.dp),
        textStyle = Theme.body.copy(fontSize = 15.sp),
        cursorBrush = SolidColor(Theme.accent),
        singleLine = singleLine,
        keyboardOptions = keyboardOptions,
        keyboardActions = keyboardActions,
        decorationBox = { inner ->
            Box {
                if (value.isEmpty()) Text(placeholder, style = Theme.body.copy(fontSize = 15.sp, color = Theme.textFaint))
                inner()
            }
        },
    )
}

@Composable
private fun Composer(
    model: ChatModel,
    copying: Boolean,
    addingAttachment: Boolean,
    onPhoto: () -> Unit,
    onFile: () -> Unit,
    onContent: ReceiveContentListener,
) {
    val context = LocalContext.current
    val notificationPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) RunService.start(context)
    }
    val sendMessage = {
        if (Build.VERSION.SDK_INT >= 33 &&
            ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            val prefs = context.getSharedPreferences("app.frange.settings", android.content.Context.MODE_PRIVATE)
            if (!prefs.getBoolean("frangeNotificationsAsked", false)) {
                prefs.edit().putBoolean("frangeNotificationsAsked", true).apply()
                notificationPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
            }
        }
        model.send()
    }
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 12.dp, vertical = 7.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        if (model.connection != Connection.Connected) {
            Text(
                if (model.connection == Connection.Reconnecting) "Reconnecting…" else "Can't reach your PC - retrying",
                style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            )
        }
        model.error?.let { Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.error)) }
        if (model.workingSubagentCount > 0) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
            ) {
                Blocks()
                Text(
                    if (model.workingSubagentCount == 1) "Subagent working…" else "${model.workingSubagentCount} subagents working…",
                    style = Theme.monoLabel.copy(color = Theme.accent),
                )
            }
        }
        val steer = model.lastSteer
        if (steer != null) {
            InterfrangeAction(onClick = sendMessage) {
                Text("↩ Steered · Redirect", style = Theme.monoLabel.copy(color = Theme.accent))
            }
        }
        if (model.suggestions.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (item in model.suggestions) {
                    InterfrangeAction(onClick = { model.applySuggestion(item) }) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Text(item.display ?: item.text.orEmpty(), style = Theme.monoLabel)
                            item.meta?.let { Text(it, style = Theme.monoLabel) }
                        }
                    }
                }
            }
        }
        if (model.attachments.isNotEmpty()) {
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                for (file in model.attachments) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        when (val state = file.upload) {
                            Attachment.Upload.Uploading -> {
                                Blocks()
                                InterfrangeAction(onClick = { model.remove(file) }) {
                                    Text("⊘ ${file.name}", style = Theme.monoLabel)
                                }
                            }
                            is Attachment.Upload.Failed -> {
                                InterfrangeAction(onClick = { model.retryUpload(file) }) {
                                    Text("! ${file.name} — retry", style = Theme.monoLabel.copy(color = Theme.error))
                                }
                                InterfrangeAction(onClick = { model.remove(file) }) {
                                    Text("⊘", style = Theme.monoLabel)
                                }
                            }
                            is Attachment.Upload.Ready -> {
                                InterfrangeAction(onClick = { model.remove(file) }) {
                                    Text("⊘ ${file.name}", style = Theme.monoLabel)
                                }
                            }
                        }
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
            Text("›", style = Theme.body.copy(fontFamily = Theme.mono, color = Theme.accent))
            Box(Modifier.weight(1f)) {
                if (model.draft.isEmpty()) {
                    Text(
                        if (model.isRunning) (if (model.agentName != null) "Send to stop ${model.agentName} and ask this instead…" else "Add a note…") else "Message ${model.agentName ?: "Hermes"}",
                        style = Theme.body.copy(color = Theme.textFaint),
                    )
                }
                BasicTextField(
                    value = model.draft,
                    onValueChange = { model.draft = it },
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 150.dp)
                        .contentReceiver(onContent),
                    textStyle = Theme.body,
                    cursorBrush = SolidColor(Theme.accent),
                )
            }
        }
        model.fusionRouteStatus?.let {
            Text(it, style = Theme.monoLabel.copy(color = Theme.textDim), modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite })
        }
        model.turnMetricsStatus?.let {
            Text(it, style = Theme.monoLabel.copy(color = Theme.textFaint))
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            val agentLabel = model.agentName?.takeIf { model.modelName != null && model.modelName != it }
                ?.let { "$it · ${ModelNames.pretty(model.modelName)}" }
            InterfrangeAction(
                onClick = { model.showModels = true },
                modifier = Modifier.weight(1f),
                enabled = !model.isRunning,
                tint = Theme.textDim,
            ) {
                Text(
                    "⇅ ${if (model.fusionActive && model.agentName == null) "Fusion" else agentLabel ?: ModelNames.pretty(model.modelName ?: model.agentName)}",
                    style = Theme.monoLabel,
                    maxLines = 1,
                    overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                )
            }
            if (addingAttachment) Blocks()
            if (copying) Text("Copied", style = Theme.monoLabel)
            InterfrangeAction(onClick = onFile, enabled = !addingAttachment && !model.isRunning, tint = Theme.textDim) {
                Text("Attach", style = Theme.monoLabel)
            }
            InterfrangeAction(onClick = onPhoto, enabled = !addingAttachment && !model.isRunning, tint = Theme.textDim) {
                Text("Photo", style = Theme.monoLabel)
            }
            if (model.isRunning || model.stopping) {
                ComposerIcon(
                    icon = R.drawable.ic_stop,
                    label = "Stop",
                    tint = Theme.error,
                    enabled = !model.stopping,
                    onClick = model::stop,
                )
            }
            ComposerIcon(
                icon = if (model.draft.isNotBlank() || model.attachments.isNotEmpty()) R.drawable.ic_send_up else R.drawable.ic_send,
                label = when {
                    model.lastSteer != null -> "Redirect"
                    model.isRunning -> "Steer"
                    else -> "Send"
                },
                tint = Theme.accent,
                enabled = !(model.opening || model.stopping || model.steering || model.completing ||
                    (model.draft.trim().isEmpty() && model.attachments.isEmpty() && model.lastSteer == null)),
                onClick = sendMessage,
            )
        }
    }
}

/** Composer glyphs use the shared chrome target while keeping their own accent/error emphasis. */
@Composable
private fun ComposerIcon(icon: Int, label: String, tint: Color, enabled: Boolean, onClick: () -> Unit) {
    InterfrangeIconAction(icon = icon, label = label, onClick = onClick, tint = tint, enabled = enabled)
}

@Composable
internal fun ModelPickerSheet(model: ChatModel, page: Boolean = false) {
    var search by remember { mutableStateOf("") }
    var panel by remember { mutableStateOf("") }
    val current = ModelChoice.baseId(model.modelName.orEmpty())
    val providers = model.modelProviders.sortedByDescending { it.isCurrent == true }
    val owner = providers.firstOrNull { p -> p.models.orEmpty().any { ModelChoice.baseId(it) == current } }
    var refreshVersion by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    var fusionStep by remember { androidx.compose.runtime.mutableIntStateOf(0) }
    var fusionLead by remember { mutableStateOf<Pair<String, String>?>(null) }

    LaunchedEffect(refreshVersion) { model.loadModels(refresh = refreshVersion > 0) }

    WorkspaceSurface(page, { model.showModels = false }) {
        Column(Modifier.fillMaxWidth().fillMaxHeight(if (page) 1f else 0.92f).padding(horizontal = 20.dp).padding(bottom = 12.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(when (fusionStep) { 1 -> "Choose the lead"; 2 -> "Choose the sidekick"; else -> "Choose model" }, style = Theme.body.copy(fontSize = 21.sp, fontWeight = FontWeight.SemiBold, color = Theme.textBright))
                Box(Modifier.weight(1f))
                InterfrangeIconAction(
                    icon = R.drawable.ic_refresh,
                    label = "Refresh",
                    onClick = { refreshVersion += 1 },
                    enabled = !model.loadingModels,
                    tint = Theme.textDim,
                )
                if (!page) InterfrangeIconAction(
                    icon = R.drawable.ic_close,
                    label = "Done",
                    onClick = { model.showModels = false },
                    tint = Theme.textDim,
                )
            }
            InterfrangeField(value = search, onValueChange = { search = it; panel = "" },
                placeholder = "Search models or providers",
                modifier = Modifier.padding(vertical = 12.dp).clip(RoundedCornerShape(13.dp)).border(1.dp, Theme.borderStrong, RoundedCornerShape(13.dp)))
            val scroll = rememberScrollState()
            LaunchedEffect(search, fusionStep) { scroll.scrollTo(0) }
            Column(Modifier.fillMaxWidth().weight(1f).verticalScroll(scroll)) {
            // This chat's own dials, above the list: thinking, and the large-context variant when the
            // route offers one. Both apply to this conversation only; the bot screen owns the profile.
            if (model.agentName == null && fusionStep == 0 && current.isNotBlank() && search.isBlank()) {
                val running = model.modelName.orEmpty()
                val caps = ModelChoice.capabilities(owner?.capabilities, running)
                val row = owner?.let { p ->
                    ModelChoice.rows(p.models.orEmpty()).firstOrNull { it.baseId == ModelChoice.baseId(running) }
                }
                val levels = ReasoningEffort.choices(caps)
                val extended = ModelChoice.isContextVariant(running)
                val context = if (extended) "Extended" else "Standard"
                val summary = if (levels.isEmpty()) "Context: $context" else "Thinking: ${ReasoningEffort.label(model.reasoningEffort)}  ·  $context"
                PickerDisclosure(ModelNames.pretty(current), summary, panel == "options") {
                    panel = if (panel == "options") "" else "options"
                }
                if (panel == "options") Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(vertical = 12.dp)) {
                    if (levels.isEmpty()) {
                        Text("This model has no thinking control.", style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                    } else {
                        Text("Thinking", style = Theme.body.copy(fontSize = 14.sp))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            Chip("Default", selected = model.reasoningEffort.isNullOrBlank(), onClick = { model.setReasoning(null) })
                            for (level in levels) {
                                Chip(ReasoningEffort.label(level), selected = model.reasoningEffort == level, onClick = { model.setReasoning(level) })
                            }
                        }
                    }
                    if (row?.hasExtended == true) {
                        Text("Context", style = Theme.body.copy(fontSize = 14.sp))
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                            Chip("Standard", selected = !extended, onClick = { if (extended) model.selectModel(row.baseId, owner?.slug, model.reasoningEffort) })
                            Chip(
                                row.extendedId?.let { ModelChoice.capabilities(owner?.capabilities, it) }
                                    ?.let { ModelChoice.window(it) }
                                    ?.let { "Extended · ${ModelChoice.budgetLabel(it)}" } ?: "Extended",
                                selected = extended,
                                onClick = { if (!extended) row.extendedId?.let { model.selectModel(it, owner?.slug, model.reasoningEffort) } },
                            )
                        }
                        Text(
                            "Chat-level choice. A fixed smaller window is a profile setting (bot screen).",
                            style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint),
                        )
                    }
                }
            }
            if (model.agentName == null && fusionStep == 0 && search.isBlank()) {
                PickerDisclosure("Fusion routing", if (model.fusionRoutingActive) "On" else "Off", panel == "fusion") {
                    panel = if (panel == "fusion") "" else "fusion"
                }
                if (panel == "fusion") Column(Modifier.padding(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                model.fusionDefaults?.let { defaults ->
                    Text("Hermes pair: ${ModelNames.pretty(defaults.lead.model)} + ${ModelNames.pretty(defaults.sidekick.model)}", style = Theme.body.copy(color = Theme.textDim, fontSize = 13.sp))
                    InterfrangeAction(onClick = { model.enableFusion(defaults.lead.model, defaults.lead.provider, defaults.sidekick.model, defaults.sidekick.provider) }, enabled = !model.completing && model.fusionKeyAvailable) {
                        Text("Use Hermes pair", style = Theme.body.copy(color = if (model.fusionKeyAvailable) Theme.accent else Theme.textFaint))
                    }
                }
                if (!model.fusionStatusLoaded) Text(if (model.loadingModels) "Checking Fusion setup…" else "Couldn’t check Fusion setup. Refresh to try again.", style = Theme.body.copy(color = Theme.textDim, fontSize = 13.sp))
                else if (!model.fusionKeyAvailable) Text("Add an OpenRouter key to the bridge to enable routing.", style = Theme.body.copy(color = Theme.textDim, fontSize = 13.sp))
                InterfrangeAction(onClick = { fusionStep = 1; search = "" }, enabled = !model.completing) {
                    Text(if (model.fusionRoutingActive) "Change Fusion models" else "Set up Fusion routing", style = Theme.body.copy(color = Theme.accent))
                }
                Text("Routes requests using OpenRouter. The request and recent chat context are sent for classification.", style = Theme.body.copy(color = Theme.textDim, fontSize = 13.sp))
                }
            }
            if (fusionStep != 0) {
                InterfrangeAction(onClick = { fusionStep = 0; fusionLead = null; search = "" }, enabled = !model.completing) { Text("Cancel setup", style = Theme.monoLabel) }
            } else if (model.fusionActive && !model.fusionRoutingActive) {
                Text("Lead: ${ModelNames.pretty(model.modelName)}. The lead delegates when useful.", style = Theme.body.copy(color = Theme.textDim, fontSize = 13.sp), modifier = Modifier.padding(top = 8.dp))
            }
            Column(
                Modifier
                    .fillMaxWidth()
                    .padding(top = 12.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                if (model.loadingModels) {
                    LoadingLabel(if (refreshVersion > 0) "Refreshing providers…" else "Loading models…")
                }
                model.error?.let { Text(it, color = Theme.error, style = Theme.body.copy(fontSize = 13.sp)) }
                if (model.modelProviders.isEmpty() && !model.loadingModels) {
                    Text(
                        model.agentName?.let { "$it doesn't offer a model choice." } ?: "No models available",
                        style = Theme.body.copy(color = Theme.textDim),
                    )
                }
                val query = search.trim()
                var matched = false
                for (provider in providers) {
                    val names = provider.names.orEmpty()
                    val labels = ModelNames.labels(provider.models.orEmpty(), names)
                    // One row per model: the `-900k` sibling is the Context switch above, not a second
                    // entry that reads as a different model.
                    val models = ModelChoice.rows(provider.models.orEmpty()).filter {
                        query.isEmpty() || it.baseId.contains(query, ignoreCase = true) ||
                            provider.name.orEmpty().contains(query, true) || provider.slug.orEmpty().contains(query, true) ||
                            (labels[it.baseId] ?: it.baseId).contains(query, ignoreCase = true)
                    }
                    if (models.isEmpty()) continue
                    matched = true
                    var collapsed by remember(provider.slug, provider.name) { mutableStateOf(false) }
                    val folded = collapsed && query.isEmpty()
                    Row(Modifier.fillMaxWidth().clickable(enabled = query.isEmpty()) { collapsed = !collapsed }
                        .padding(horizontal = 10.dp, vertical = 13.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text(provider.name ?: provider.slug ?: "Provider", modifier = Modifier.weight(1f),
                            style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim, fontWeight = FontWeight.Medium))
                        Text("${models.size}" + if (query.isNotEmpty()) "" else if (folded) "  +" else "  −", style = Theme.monoLabel)
                    }
                    if (folded) continue
                    for (choice in models) {
                        val id = choice.baseId
                        val selected = fusionStep == 0 && owner === provider && current == id
                        val window = ModelChoice.window(ModelChoice.capabilities(provider.capabilities, id))
                        InterfrangeAction(
                            onClick = {
                                if (fusionStep == 1 && provider.slug != null) {
                                    fusionLead = id to provider.slug
                                    fusionStep = 2
                                    search = ""
                                } else if (fusionStep == 2 && provider.slug != null && fusionLead != null) {
                                    val lead = fusionLead!!
                                    model.enableFusion(lead.first, lead.second, id, provider.slug)
                                } else if (fusionStep == 0) model.selectModel(id, provider.slug)
                            },
                            enabled = !model.completing && (fusionStep == 0 || provider.slug != null),
                            tint = if (selected) Theme.textBright else Theme.accent,
                            modifier = Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp))
                                .background(if (selected) Theme.accent.copy(alpha = 0.12f) else Theme.canvas),
                        ) {
                            Row(Modifier.fillMaxWidth().heightIn(min = 46.dp).padding(horizontal = 7.dp),
                                horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
                                Text(
                                    labels[id] ?: id,
                                    style = Theme.body.copy(fontSize = 15.sp, color = if (selected) Theme.accent else Theme.textBright),
                                    modifier = Modifier.weight(1f),
                                )
                                if (window != null) {
                                    Text(
                                        ModelChoice.budgetLabel(window) + if (choice.hasExtended) " +" else " ctx",
                                        style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint),
                                    )
                                }
                                if (selected) Text("✓", color = Theme.accent)
                            }
                        }
                    }
                }
                if (!matched && query.isNotEmpty() && !model.loadingModels && providers.isNotEmpty()) {
                    Text("No matching models", style = Theme.body.copy(color = Theme.textDim))
                }
            }
            }
        }
    }
}

@Composable
private fun PickerDisclosure(title: String, detail: String, open: Boolean, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().padding(bottom = 6.dp).clip(RoundedCornerShape(14.dp))
        .background(Theme.raised).clickable(onClick = onClick).padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(title, style = Theme.body.copy(fontSize = 16.sp, fontWeight = FontWeight.Medium, color = Theme.textBright))
            if (detail.length > 3) Text(detail, style = Theme.body.copy(color = Theme.textDim, fontSize = 13.sp))
        }
        if (detail.length <= 3) Text(detail, style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
        Text(if (open) "−" else "+", style = Theme.body.copy(color = Theme.accent))
    }
}
