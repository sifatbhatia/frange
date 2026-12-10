package app.frange.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.frange.bridge.BridgeClient
import app.frange.kit.BrowserLiveContent
import app.frange.kit.bool
import app.frange.kit.str
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlin.math.min

private val GlassBg = Color(0xE816181E)
private val GlassBorder = Color(0x4DFFFFFF)
private val LiveGreen = Color(0xFF22C55E)
private val WarnAmber = Color(0xFFF59E0B)

/**
 * Hark-Pro-inspired inline live browser viewport card + expandable full-screen
 * interactive takeover viewer for Android.
 */
@Composable
fun BrowserLiveCard(content: BrowserLiveContent, client: BridgeClient) {
    val frameUrl = content.frameUrl ?: "/api/browser/live/${content.sessionId}/frame"
    val statusUrl = content.statusUrl ?: "/api/browser/live/${content.sessionId}/status"
    val inputUrl = content.inputUrl ?: "/api/browser/live/${content.sessionId}/input"

    var bitmap by remember(content.sessionId, content.snapshotUrl) { mutableStateOf<ImageBitmap?>(null) }
    var lastEtag by remember(content.sessionId) { mutableStateOf<String?>(null) }
    var liveTitle by remember(content.sessionId) { mutableStateOf(content.title.orEmpty()) }
    var liveUrl by remember(content.sessionId) { mutableStateOf(content.url.orEmpty()) }
    var liveLabel by remember(content.sessionId) { mutableStateOf(content.label.orEmpty()) }
    var expanded by remember { mutableStateOf(false) }

    LaunchedEffect(content.title, content.url, content.label) {
        if (!content.title.isNullOrBlank()) liveTitle = content.title
        if (!content.url.isNullOrBlank()) liveUrl = content.url
        if (!content.label.isNullOrBlank()) liveLabel = content.label
    }

    LaunchedEffect(content.sessionId, content.active, content.snapshotUrl) {
        if (content.active) {
            var tick = 0
            while (isActive) {
                runCatching {
                    val (bytes, etag) = client.browserLiveFrame(frameUrl, lastEtag)
                    lastEtag = etag
                    if (bytes != null && bytes.isNotEmpty()) {
                        val decoded = withContext(Dispatchers.Default) {
                            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                        }
                        if (decoded != null) bitmap = decoded
                    }
                    if (tick % 2 == 0) {
                        client.browserLiveStatus(statusUrl)?.let { st ->
                            st["title"].str?.takeIf { it.isNotBlank() }?.let { liveTitle = it }
                            st["url"].str?.takeIf { it.isNotBlank() }?.let { liveUrl = it }
                            st["label"].str?.takeIf { it.isNotBlank() }?.let { liveLabel = it }
                        }
                    }
                }
                tick++
                delay(700)
            }
        } else {
            val settledPath = content.snapshotUrl?.takeIf { it.isNotBlank() } ?: frameUrl
            runCatching {
                val (bytes, _) = client.browserLiveFrame(settledPath)
                if (bytes != null && bytes.isNotEmpty()) {
                    val decoded = withContext(Dispatchers.Default) {
                        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                    }
                    if (decoded != null) bitmap = decoded
                }
            }
        }
    }

    val headline = when {
        !content.active && liveTitle.isNotBlank() -> liveTitle
        liveLabel.isNotBlank() -> liveLabel
        liveTitle.isNotBlank() -> liveTitle
        else -> "Browser"
    }
    val ok = content.success != false

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .aspectRatio(16f / 10f)
            .clip(RoundedCornerShape(18.dp))
            .background(Color(0xFF0E1016))
            .border(1.dp, Theme.border, RoundedCornerShape(18.dp))
            .clickable { expanded = true },
    ) {
        val bmp = bitmap
        if (bmp != null) {
            Image(
                bitmap = bmp,
                contentDescription = headline,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
        } else {
            Text(
                text = if (content.active) "Starting live browser…" else "Browser snapshot",
                style = Theme.monoLabel.copy(color = Theme.textDim),
                modifier = Modifier.align(Alignment.Center),
            )
        }

        // Bottom overlay bar: floating frosted status pill + circular expand button (Hark Pro layout)
        Row(
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .fillMaxWidth()
                .padding(10.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(
                modifier = Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(20.dp))
                    .background(GlassBg)
                    .border(1.dp, GlassBorder, RoundedCornerShape(20.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                if (content.active) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(14.dp),
                        strokeWidth = 2.dp,
                        color = LiveGreen,
                    )
                } else {
                    Text(
                        text = if (ok) "✓" else "!",
                        color = if (ok) LiveGreen else WarnAmber,
                        fontSize = 14.sp,
                        fontWeight = FontWeight.Bold,
                    )
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = headline,
                        color = Color.White,
                        fontSize = 13.sp,
                        fontWeight = FontWeight.Medium,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                    if (liveUrl.isNotBlank()) {
                        Text(
                            text = liveUrl.removePrefix("https://").removePrefix("http://"),
                            style = Theme.monoLabel.copy(fontSize = 10.sp, color = Color(0xFFB0B7C3)),
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                }
            }

            Box(
                modifier = Modifier
                    .size(40.dp)
                    .clip(CircleShape)
                    .background(GlassBg)
                    .border(1.dp, GlassBorder, CircleShape)
                    .clickable { expanded = true },
                contentAlignment = Alignment.Center,
            ) {
                Text("⤢", color = Color.White, fontSize = 16.sp, fontWeight = FontWeight.SemiBold)
            }
        }
    }

    if (expanded) {
        BrowserTakeoverDialog(
            frameUrl = frameUrl,
            statusUrl = statusUrl,
            inputUrl = inputUrl,
            initialBitmap = bitmap,
            initialUrl = liveUrl,
            initialTitle = headline,
            client = client,
            onBitmapUpdated = { bitmap = it },
            onDismiss = { expanded = false },
        )
    }
}

@Composable
private fun BrowserTakeoverDialog(
    frameUrl: String,
    statusUrl: String,
    inputUrl: String,
    initialBitmap: ImageBitmap?,
    initialUrl: String,
    initialTitle: String,
    client: BridgeClient,
    onBitmapUpdated: (ImageBitmap) -> Unit,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var bitmap by remember { mutableStateOf(initialBitmap) }
    var urlDraft by remember { mutableStateOf(initialUrl) }
    var typeDraft by remember { mutableStateOf("") }
    var statusText by remember { mutableStateOf("Tap page to click · scroll or type below") }
    var browserOpen by remember { mutableStateOf(true) }
    var stageSize by remember { mutableStateOf(IntSize.Zero) }
    var lastTap by remember { mutableStateOf<Offset?>(null) }

    suspend fun refreshFrame(force: Boolean) {
        runCatching {
            val path = if (force) "$frameUrl?refresh=1" else frameUrl
            val (bytes, _) = client.browserLiveFrame(path)
            if (bytes != null && bytes.isNotEmpty()) {
                val decoded = withContext(Dispatchers.Default) {
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                }
                if (decoded != null) {
                    bitmap = decoded
                    onBitmapUpdated(decoded)
                }
            }
            client.browserLiveStatus(statusUrl)?.let { st ->
                st["url"].str?.takeIf { it.isNotBlank() }?.let { if (urlDraft.isBlank()) urlDraft = it }
                browserOpen = st["browserOpen"].bool == true || st["active"].bool == true
            }
        }
    }

    fun sendInput(payload: JsonObject, hint: String) {
        scope.launch {
            statusText = hint
            val ok = runCatching { client.browserLiveInput(inputUrl, payload) }.getOrDefault(false)
            if (!ok) {
                statusText = "Browser session closed (read-only snapshot)"
            } else {
                refreshFrame(force = false)
            }
        }
    }

    LaunchedEffect(frameUrl) {
        while (isActive) {
            refreshFrame(force = true)
            delay(750)
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(Color(0xFF0B0D12))
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(10.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            // Top bar: Back, Reload, URL bar, Done
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                TakeoverChip("←") { sendInput(buildJsonObject { put("type", JsonPrimitive("back")) }, "Going back…") }
                TakeoverChip("↻") { sendInput(buildJsonObject { put("type", JsonPrimitive("reload")) }, "Reloading…") }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(Color(0xFF171A23))
                        .border(1.dp, Color(0x33FFFFFF), RoundedCornerShape(10.dp))
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                ) {
                    BasicTextField(
                        value = urlDraft,
                        onValueChange = { urlDraft = it },
                        singleLine = true,
                        textStyle = Theme.monoLabel.copy(color = Color.White, fontSize = 12.sp),
                        cursorBrush = SolidColor(LiveGreen),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                        keyboardActions = KeyboardActions(onGo = {
                            if (urlDraft.isNotBlank()) {
                                sendInput(
                                    buildJsonObject {
                                        put("type", JsonPrimitive("navigate"))
                                        put("url", JsonPrimitive(urlDraft.trim()))
                                    },
                                    "Navigating…",
                                )
                            }
                        }),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                TakeoverChip("Done", accent = true) { onDismiss() }
            }

            // Live interactive viewport
            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(14.dp))
                    .background(Color(0xFF06070A))
                    .border(1.dp, Color(0x28FFFFFF), RoundedCornerShape(14.dp))
                    .onSizeChanged { stageSize = it }
                    .pointerInput(bitmap, stageSize) {
                        detectTapGestures { offset ->
                            val bmp = bitmap ?: return@detectTapGestures
                            val sw = stageSize.width.toFloat()
                            val sh = stageSize.height.toFloat()
                            if (sw <= 0f || sh <= 0f) return@detectTapGestures
                            val bw = bmp.width.toFloat().coerceAtLeast(1f)
                            val bh = bmp.height.toFloat().coerceAtLeast(1f)
                            val scale = min(sw / bw, sh / bh)
                            val rw = bw * scale
                            val rh = bh * scale
                            val ox = (sw - rw) / 2f
                            val oy = (sh - rh) / 2f
                            if (offset.x < ox || offset.x > ox + rw || offset.y < oy || offset.y > oy + rh) return@detectTapGestures
                            val nx = ((offset.x - ox) / rw).coerceIn(0f, 1f).toDouble()
                            val ny = ((offset.y - oy) / rh).coerceIn(0f, 1f).toDouble()
                            lastTap = offset
                            sendInput(
                                buildJsonObject {
                                    put("type", JsonPrimitive("click"))
                                    put("nx", JsonPrimitive(nx))
                                    put("ny", JsonPrimitive(ny))
                                },
                                "Clicked (${(nx * 100).toInt()}%, ${(ny * 100).toInt()}%)",
                            )
                        }
                    },
                contentAlignment = Alignment.Center,
            ) {
                val bmp = bitmap
                if (bmp != null) {
                    Image(
                        bitmap = bmp,
                        contentDescription = initialTitle,
                        contentScale = ContentScale.Fit,
                        modifier = Modifier.fillMaxSize(),
                    )
                } else {
                    Text("Waiting for browser frame…", style = Theme.monoLabel.copy(color = Theme.textDim))
                }

                // Status badge top-right
                Box(
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(10.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(GlassBg)
                        .padding(horizontal = 8.dp, vertical = 4.dp),
                ) {
                    Text(
                        text = if (browserOpen) "● Interactive" else "Snapshot",
                        color = if (browserOpen) LiveGreen else Color(0xFF9CA3AF),
                        fontSize = 11.sp,
                        fontWeight = FontWeight.Medium,
                    )
                }
            }

            // Bottom takeover input + quick keys
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(Color(0xFF171A23))
                        .border(1.dp, Color(0x33FFFFFF), RoundedCornerShape(10.dp))
                        .padding(horizontal = 10.dp, vertical = 9.dp),
                ) {
                    if (typeDraft.isEmpty()) {
                        Text("Type into focused field…", color = Color(0xFF6B7280), fontSize = 13.sp)
                    }
                    BasicTextField(
                        value = typeDraft,
                        onValueChange = { typeDraft = it },
                        singleLine = true,
                        textStyle = Theme.body.copy(color = Color.White, fontSize = 13.sp),
                        cursorBrush = SolidColor(LiveGreen),
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = {
                            val t = typeDraft
                            typeDraft = ""
                            val payload = if (t.isEmpty()) {
                                buildJsonObject { put("type", JsonPrimitive("key")); put("key", JsonPrimitive("Enter")) }
                            } else {
                                buildJsonObject {
                                    put("type", JsonPrimitive("type"))
                                    put("text", JsonPrimitive(t))
                                    put("submit", JsonPrimitive(true))
                                }
                            }
                            sendInput(payload, if (t.isEmpty()) "Enter" else "Typed text")
                        }),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                TakeoverChip("↵") {
                    val t = typeDraft
                    typeDraft = ""
                    val payload = if (t.isEmpty()) {
                        buildJsonObject { put("type", JsonPrimitive("key")); put("key", JsonPrimitive("Enter")) }
                    } else {
                        buildJsonObject { put("type", JsonPrimitive("type")); put("text", JsonPrimitive(t)); put("submit", JsonPrimitive(true)) }
                    }
                    sendInput(payload, "Sent")
                }
                TakeoverChip("⌫") { sendInput(buildJsonObject { put("type", JsonPrimitive("key")); put("key", JsonPrimitive("Backspace")) }, "Backspace") }
                TakeoverChip("↑") {
                    sendInput(buildJsonObject {
                        put("type", JsonPrimitive("wheel")); put("nx", JsonPrimitive(0.5)); put("ny", JsonPrimitive(0.5)); put("deltaY", JsonPrimitive(-420.0))
                    }, "Scrolled up")
                }
                TakeoverChip("↓") {
                    sendInput(buildJsonObject {
                        put("type", JsonPrimitive("wheel")); put("nx", JsonPrimitive(0.5)); put("ny", JsonPrimitive(0.5)); put("deltaY", JsonPrimitive(420.0))
                    }, "Scrolled down")
                }
            }

            Text(
                text = statusText,
                style = Theme.monoLabel.copy(fontSize = 11.sp, color = Color(0xFF9CA3AF)),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(Modifier.height(2.dp))
        }
    }
}

@Composable
private fun TakeoverChip(label: String, accent: Boolean = false, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(if (accent) Color(0xFF1F2937) else Color(0xFF171A23))
            .border(1.dp, if (accent) LiveGreen.copy(alpha = 0.55f) else Color(0x33FFFFFF), RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, color = Color.White, fontSize = 13.sp, fontWeight = FontWeight.Medium)
    }
}
