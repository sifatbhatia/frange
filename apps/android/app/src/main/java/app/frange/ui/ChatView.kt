@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.frange.ui

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextField
import androidx.compose.material3.TextFieldDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.kit.ChatItem
import app.frange.kit.ModelNames
import app.frange.kit.ModelProvider
import app.frange.kit.Prompt
import app.frange.kit.Work
import app.frange.store.Attachment
import app.frange.store.ChatModel
import app.frange.store.SettingsModel
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

@Composable
fun ChatView(model: ChatModel, settings: SettingsModel) {
    val clipboard = LocalClipboardManager.current
    val scope = rememberCoroutineScope()
    var copying by remember { mutableStateOf(false) }
    var addingAttachment by remember { mutableStateOf(false) }
    val context = LocalContext.current

    fun copy(text: String) {
        clipboard.setText(AnnotatedString(text))
        settings.play(SettingsModel.Sound.Copy)
        copying = true
        scope.launch {
            delay(1000)
            copying = false
        }
    }

    suspend fun readAttachment(uri: Uri) {
        addingAttachment = true
        try {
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
                    if (out.size() + read > Attachment.MAX_BYTES) throw app.frange.bridge.BridgeFailure.LargeFile()
                    out.write(buffer, 0, read)
                }
                out.toByteArray()
            } ?: throw app.frange.bridge.BridgeFailure.EmptyFile()
            model.add(Attachment.make(name, mime, data))
        } catch (e: Exception) {
            model.error = app.frange.bridge.BridgeFailure.friendly(e, model.bridgeHost)
        } finally {
            addingAttachment = false
        }
    }

    val photoPicker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) scope.launch { readAttachment(uri) }
    }
    val filePicker = rememberLauncherForActivityResult(ActivityResultContracts.OpenMultipleDocuments()) { uris ->
        for (uri in uris) scope.launch { readAttachment(uri) }
    }

    LaunchedEffect(model.draft) { model.completeSlash(model.draft) }

    Column(Modifier.fillMaxSize().background(Theme.canvas)) {
        Transcript(model, ::copy, Modifier.weight(1f))
        Hairline()
        Composer(
            model = model,
            copying = copying,
            addingAttachment = addingAttachment,
            onPhoto = { photoPicker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
            onFile = { filePicker.launch(arrayOf("*/*")) },
        )
    }

    if (model.showModels) {
        ModelPickerSheet(model)
    }
}

@Composable
private fun Transcript(model: ChatModel, copy: (String) -> Unit, modifier: Modifier = Modifier) {
    val state = rememberLazyListState()
    // Read the mutation tick so mutations recompose this list.
    @Suppress("UNUSED_EXPRESSION") model.transcriptTick
    val items = remember(model.transcript, model.transcriptTick) { model.transcript.items.takeLast(200) }

    LaunchedEffect(items.lastOrNull()?.id, model.isRunning) {
        if (model.isRunning && items.isNotEmpty()) state.animateScrollToItem(items.size)
    }
    LaunchedEffect(model.transcriptTick) {
        if (model.isRunning) state.scrollToItem(items.size)
    }

    LazyColumn(
        state = state,
        modifier = modifier.fillMaxWidth(),
        contentPadding = androidx.compose.foundation.layout.PaddingValues(horizontal = 20.dp, vertical = 18.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
    ) {
        if (model.opening) {
            item { LoadingLabel("Opening conversation…") }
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
                for (file in content.files) {
                    Text("📎 $file", style = Theme.monoLabel)
                }
            }
        }
        is ChatItem.Content.Assistant -> {
            if (content.text.isNotEmpty() || content.streaming) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    MarkdownView(content.text, copy)
                    if (content.streaming) {
                        LoadingLabel("Reply arriving…")
                    } else {
                        FrangeAction(onClick = { copy(content.text) }, tint = Theme.textDim) {
                            Text("Copy reply", style = Theme.monoLabel)
                        }
                    }
                }
            }
        }
        is ChatItem.Content.WorkItem -> WorkFold(content.work)
        is ChatItem.Content.Note -> SelectionContainer {
            Text(content.text, style = Theme.body.copy(fontSize = 15.sp, color = if (content.isError) Theme.error else Theme.textDim))
        }
        is ChatItem.Content.PromptItem -> PromptCard(content.prompt, model)
        is ChatItem.Content.ActivityItem -> ActivityCardView(content.content, model::sendGeneratedPrompt)
    }
}

@Composable
private fun WorkFold(work: Work) {
    var expanded by remember { mutableStateOf(false) }
    if (work.entries.isEmpty()) {
        LoadingLabel(work.label)
        return
    }
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        Hairline()
        FrangeAction(onClick = { expanded = !expanded }, tint = Theme.textDim) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (work.live) Blocks()
                Text(if (expanded) "▾" else "▸", style = Theme.monoLabel)
                Text(work.label, style = Theme.monoLabel)
            }
        }
        if (expanded) {
            Column(verticalArrangement = Arrangement.spacedBy(5.dp), modifier = Modifier.padding(start = 12.dp)) {
                for (entry in work.entries) {
                    when (val kind = entry.kind) {
                        Work.Entry.Kind.Reasoning -> SelectionContainer {
                            Text(entry.text, style = Theme.body.copy(fontSize = 15.sp, color = Theme.textDim))
                        }
                        is Work.Entry.Kind.Tool -> Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            Text("⌁ ${kind.name}", style = Theme.monoLabel.copy(color = Theme.textBright))
                            if (entry.text.isNotEmpty()) {
                                SelectionContainer { Text(entry.text, style = Theme.monoLabel) }
                            }
                            entry.result?.takeIf { it.isNotEmpty() }?.let {
                                SelectionContainer { Text(it, style = Theme.monoLabel) }
                            }
                        }
                    }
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
                    FrangeAction(onClick = { model.respond(prompt, choice.value) }, enabled = !busy) {
                        Text(choice.label, style = Theme.body.copy(fontSize = 15.sp))
                    }
                }
                if (prompt.kind == Prompt.Kind.Clarify) {
                    FrangeField(value = response, onValueChange = { response = it }, placeholder = "Your answer")
                    FrangeAction(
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
fun FrangeField(
    value: String,
    onValueChange: (String) -> Unit,
    placeholder: String,
    modifier: Modifier = Modifier,
    singleLine: Boolean = true,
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
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.None),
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
) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(Theme.canvas)
            .imePadding()
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        model.error?.let { Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.error)) }
        val steer = model.lastSteer
        if (steer != null) {
            FrangeAction(onClick = model::send) {
                Text("↩ Steered · Redirect", style = Theme.monoLabel.copy(color = Theme.accent))
            }
        }
        if (model.suggestions.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for (item in model.suggestions) {
                    FrangeAction(onClick = { model.applySuggestion(item) }) {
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
                    FrangeAction(onClick = { model.remove(file) }) {
                        Text("⊘ ${file.name}", style = Theme.monoLabel)
                    }
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top) {
            Text("›", style = Theme.body.copy(fontFamily = Theme.mono, color = Theme.accent))
            Box(Modifier.weight(1f)) {
                if (model.draft.isEmpty()) {
                    Text(
                        if (model.isRunning) "Add a note…" else "Write a message…",
                        style = Theme.body.copy(color = Theme.textFaint),
                    )
                }
                BasicTextField(
                    value = model.draft,
                    onValueChange = { model.draft = it },
                    modifier = Modifier.fillMaxWidth().heightIn(max = 150.dp),
                    textStyle = Theme.body,
                    cursorBrush = SolidColor(Theme.accent),
                )
            }
        }
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
            val agentLabel = model.agentName?.takeIf { model.modelName != null && model.modelName != it }
                ?.let { "$it · ${ModelNames.pretty(model.modelName)}" }
            FrangeAction(
                onClick = { model.showModels = true },
                enabled = !model.isRunning,
                tint = Theme.textDim,
            ) {
                Text("⇅ ${agentLabel ?: ModelNames.pretty(model.modelName ?: model.agentName)}", style = Theme.monoLabel)
            }
            Box(Modifier.weight(1f))
            if (addingAttachment) Blocks()
            if (copying) Text("Copied", style = Theme.monoLabel)
            FrangeAction(onClick = onFile, enabled = !addingAttachment && !model.isRunning, tint = Theme.textDim) {
                Text("Attach", style = Theme.monoLabel)
            }
            FrangeAction(onClick = onPhoto, enabled = !addingAttachment && !model.isRunning, tint = Theme.textDim) {
                Text("Photo", style = Theme.monoLabel)
            }
            if (model.isRunning || model.stopping) {
                FrangeAction(onClick = model::stop, enabled = !model.stopping, tint = Theme.error) {
                    Text("Stop", style = Theme.monoLabel)
                }
            }
            FrangeAction(
                onClick = model::send,
                enabled = !(model.opening || model.stopping || model.steering || model.completing ||
                    (model.draft.trim().isEmpty() && model.attachments.isEmpty() && model.lastSteer == null)),
            ) {
                Text(
                    when {
                        model.lastSteer != null -> "Redirect"
                        model.isRunning -> "Steer"
                        else -> "Send"
                    },
                    style = Theme.monoLabel,
                )
            }
        }
    }
}

@Composable
private fun ModelPickerSheet(model: ChatModel) {
    var search by remember { mutableStateOf("") }
    var refreshVersion by remember { androidx.compose.runtime.mutableIntStateOf(0) }

    LaunchedEffect(refreshVersion) { model.loadModels(refresh = refreshVersion > 0) }

    ModalBottomSheet(
        onDismissRequest = { model.showModels = false },
        containerColor = Theme.canvas,
        contentColor = Theme.text,
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 24.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Model", style = Theme.body.copy(fontWeight = FontWeight.SemiBold, color = Theme.textBright))
                Box(Modifier.weight(1f))
                FrangeAction(onClick = { refreshVersion += 1 }, enabled = !model.loadingModels, tint = Theme.textDim) {
                    Text("Refresh", style = Theme.monoLabel)
                }
                FrangeAction(onClick = { model.showModels = false }) {
                    Text("Done", style = Theme.monoLabel)
                }
            }
            FrangeField(value = search, onValueChange = { search = it }, placeholder = "Search models")
            Column(
                Modifier
                    .fillMaxWidth()
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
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
                for (provider in model.modelProviders) {
                    val names = provider.names.orEmpty()
                    val models = provider.models.orEmpty().filter {
                        search.isEmpty() || it.contains(search, ignoreCase = true) ||
                            (names[it] ?: ModelNames.pretty(it)).contains(search, ignoreCase = true)
                    }
                    if (models.isEmpty()) continue
                    Text(
                        provider.name ?: provider.slug ?: "Provider",
                        style = Theme.monoLabel,
                        modifier = Modifier.padding(top = 10.dp, bottom = 4.dp),
                    )
                    for (choice in models) {
                        val selected = choice == model.modelName || names[choice] == model.modelName
                        FrangeAction(
                            onClick = { model.selectModel(choice, provider.slug) },
                            enabled = !model.completing,
                            tint = if (selected) Theme.textBright else Theme.accent,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Text(
                                (if (selected) "✓ " else "  ") + (names[choice] ?: ModelNames.pretty(choice)),
                                style = Theme.body.copy(fontSize = 15.sp),
                            )
                        }
                    }
                }
            }
        }
    }
}
