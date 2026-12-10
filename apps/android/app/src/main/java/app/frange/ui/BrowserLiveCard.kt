package app.frange.ui

import android.graphics.BitmapFactory
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectVerticalDragGestures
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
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

// Exact Interfrange palette tokens
private val ColCanvas = Color(0xFF121110)
private val ColCharcoal = Color(0xFF1A1918)
private val ColRaised = Color(0xFF232220)
private val ColBorder = Color(0xFF302E2B)
private val ColTextBright = Color(0xFFEFEBDF)
private val ColTextDim = Color(0xFF9A978D)
private val ColTextFaint = Color(0xFF6E6C65)
private val ColSky = Color(0xFF8DB8E8)
private val ColError = Color(0xFFE07B6A)
private val ColSage = Color(0xFFB5C99A)

private const val INLINE_FRAME_WIDTH = 960
private const val STATUS_INTERVAL_MS = 2000L
private const val MIN_POLL_GAP_MS = 150L
private const val SCROLL_STEP_PAGE_PX = 160f

/** Frame sequence carried by a live-frame ETag (`"bf-<seq>"`), or -1 when there is none yet. */
internal fun browserFrameSeq(etag: String?): Long =
    etag?.removePrefix("W/")?.trim('"')?.removePrefix("bf-")?.toLongOrNull() ?: -1L

/**
 * The frame URL as a long-poll: Hermes holds the request until a frame newer than [seq] exists.
 * [refresh] also asks an idle browser for a fresh capture (the takeover view; a running step is
 * sampled already). [width] requests a downscaled frame for small surfaces.
 */
internal fun browserLongPollPath(frameUrl: String, seq: Long, refresh: Boolean, width: Int? = null): String =
    buildString {
        append(frameUrl)
        append(if (frameUrl.contains('?')) '&' else '?')
        append("after=").append(seq).append("&wait=1500")
        if (refresh) append("&refresh=1")
        if (width != null) append("&w=").append(width)
    }

/**
 * Quiet editorial inline live browser card + full-screen interactive takeover viewer
 * styled with the Interfrange warm charcoal & sky palette.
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
            var lastStatusAt = 0L
            while (isActive) {
                val started = System.currentTimeMillis()
                runCatching {
                    // Long-poll: Hermes answers when a newer frame exists, so there is no fixed
                    // interval to wait out. The card is small, so it asks for a 960px frame.
                    val path = browserLongPollPath(frameUrl, browserFrameSeq(lastEtag), refresh = false, width = INLINE_FRAME_WIDTH)
                    val (bytes, etag) = client.browserLiveFrame(path, lastEtag)
                    lastEtag = etag
                    if (bytes != null && bytes.isNotEmpty()) {
                        val decoded = withContext(Dispatchers.Default) {
                            BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                        }
                        if (decoded != null) bitmap = decoded
                    }
                    if (started - lastStatusAt >= STATUS_INTERVAL_MS) {
                        lastStatusAt = started
                        client.browserLiveStatus(statusUrl)?.let { st ->
                            st["title"].str?.takeIf { it.isNotBlank() }?.let { liveTitle = it }
                            st["url"].str?.takeIf { it.isNotBlank() }?.let { liveUrl = it }
                            st["label"].str?.takeIf { it.isNotBlank() }?.let { liveLabel = it }
                        }
                    }
                }
                // Floor between requests: a failure or an older gateway must not spin.
                val spent = System.currentTimeMillis() - started
                if (spent < MIN_POLL_GAP_MS) delay(MIN_POLL_GAP_MS - spent)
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
    val shape = RoundedCornerShape(10.dp)

    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(ColCharcoal)
            .border(1.dp, ColBorder, shape)
            .clickable { expanded = true },
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(16f / 10f)
                .background(ColCanvas),
            contentAlignment = Alignment.Center,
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
                    text = if (content.active) "Loading browser view…" else if (ok) "No preview captured" else "Browser step did not complete",
                    style = Theme.monoLabel.copy(color = ColTextFaint, fontSize = 12.sp),
                )
            }
        }

        HorizontalDivider(thickness = 1.dp, color = ColBorder)

        Row(
            modifier = Modifier
                .fillMaxWidth()
                .background(ColCharcoal)
                .padding(horizontal = 12.dp, vertical = 9.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            if (content.active) {
                CircularProgressIndicator(
                    modifier = Modifier.size(12.dp),
                    strokeWidth = 1.5.dp,
                    color = ColTextDim,
                )
            } else {
                Text(
                    text = if (ok) "✓" else "!",
                    style = Theme.monoLabel.copy(color = if (ok) ColSage else ColError, fontSize = 12.sp),
                )
            }

            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = headline,
                    color = ColTextBright,
                    fontSize = 13.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (liveUrl.isNotBlank()) {
                    Text(
                        text = liveUrl.removePrefix("https://").removePrefix("http://"),
                        style = Theme.monoLabel.copy(fontSize = 11.sp, color = ColTextFaint),
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }

            Text(
                text = "Control",
                style = Theme.monoLabel.copy(color = ColSky, fontSize = 12.sp),
                modifier = Modifier
                    .clickable { expanded = true }
                    .padding(horizontal = 4.dp, vertical = 2.dp),
            )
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
    var statusText by remember { mutableStateOf("Tap the page to click · swipe to scroll · type below") }
    var statusIsError by remember { mutableStateOf(false) }
    var browserOpen by remember { mutableStateOf(true) }
    var stageSize by remember { mutableStateOf(IntSize.Zero) }

    fun sendInput(payload: JsonObject, hint: String) {
        scope.launch {
            statusText = hint
            statusIsError = false
            // No follow-up fetch: Hermes captures once after the action and the long-poll below
            // delivers that frame the moment it exists.
            val ok = runCatching { client.browserLiveInput(inputUrl, payload) }.getOrDefault(false)
            if (!ok) {
                statusText = "The browser is closed. This is a saved snapshot."
                statusIsError = true
            }
        }
    }

    LaunchedEffect(frameUrl) {
        var etag: String? = null
        var lastStatusAt = 0L
        while (isActive) {
            val started = System.currentTimeMillis()
            runCatching {
                val path = browserLongPollPath(frameUrl, browserFrameSeq(etag), refresh = true)
                val (bytes, nextEtag) = client.browserLiveFrame(path, etag)
                etag = nextEtag
                if (bytes != null && bytes.isNotEmpty()) {
                    val decoded = withContext(Dispatchers.Default) {
                        BitmapFactory.decodeByteArray(bytes, 0, bytes.size)?.asImageBitmap()
                    }
                    if (decoded != null) {
                        bitmap = decoded
                        onBitmapUpdated(decoded)
                    }
                }
                if (started - lastStatusAt >= STATUS_INTERVAL_MS) {
                    lastStatusAt = started
                    client.browserLiveStatus(statusUrl)?.let { st ->
                        st["url"].str?.takeIf { it.isNotBlank() }?.let { if (urlDraft.isBlank()) urlDraft = it }
                        browserOpen = st["browserOpen"].bool == true || st["active"].bool == true
                    }
                }
            }
            val spent = System.currentTimeMillis() - started
            if (spent < MIN_POLL_GAP_MS) delay(MIN_POLL_GAP_MS - spent)
        }
    }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false),
    ) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(ColCanvas)
                .statusBarsPadding()
                .navigationBarsPadding()
                .imePadding()
                .padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                TakeoverAction("←") { sendInput(buildJsonObject { put("type", JsonPrimitive("back")) }, "Back") }
                TakeoverAction("↻") { sendInput(buildJsonObject { put("type", JsonPrimitive("reload")) }, "Reloading…") }
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(8.dp))
                        .background(ColRaised)
                        .border(1.dp, ColBorder, RoundedCornerShape(8.dp))
                        .padding(horizontal = 10.dp, vertical = 8.dp),
                ) {
                    BasicTextField(
                        value = urlDraft,
                        onValueChange = { urlDraft = it },
                        singleLine = true,
                        textStyle = Theme.monoLabel.copy(color = ColTextBright, fontSize = 12.sp),
                        cursorBrush = SolidColor(ColSky),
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
                TakeoverAction("Done") { onDismiss() }
            }

            Box(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(8.dp))
                    .background(ColCharcoal)
                    .border(1.dp, ColBorder, RoundedCornerShape(8.dp))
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
                            sendInput(
                                buildJsonObject {
                                    put("type", JsonPrimitive("click"))
                                    put("nx", JsonPrimitive(nx))
                                    put("ny", JsonPrimitive(ny))
                                },
                                "Click ${(nx * 100).toInt()}%, ${(ny * 100).toInt()}%",
                            )
                        }
                    }
                    // Swipe on the page to scroll it: the drag is converted from screen pixels to
                    // page pixels and sent in steps, so the page follows the finger.
                    .pointerInput(bitmap, stageSize) {
                        var pending = 0f
                        fun flush(force: Boolean) {
                            val bmp = bitmap ?: return
                            val sw = stageSize.width.toFloat()
                            val sh = stageSize.height.toFloat()
                            if (sw <= 0f || sh <= 0f) return
                            val scale = min(sw / bmp.width.coerceAtLeast(1), sh / bmp.height.coerceAtLeast(1))
                            if (scale <= 0f) return
                            val pagePixels = pending / scale
                            if (!force && kotlin.math.abs(pagePixels) < SCROLL_STEP_PAGE_PX) return
                            if (pagePixels == 0f) return
                            pending = 0f
                            sendInput(
                                buildJsonObject {
                                    put("type", JsonPrimitive("wheel"))
                                    put("nx", JsonPrimitive(0.5))
                                    put("ny", JsonPrimitive(0.5))
                                    put("deltaY", JsonPrimitive(pagePixels.toDouble()))
                                },
                                "Scroll",
                            )
                        }
                        detectVerticalDragGestures(
                            onDragEnd = { flush(force = true) },
                            onDragCancel = { pending = 0f },
                        ) { change, dragAmount ->
                            change.consume()
                            pending -= dragAmount // finger up = page scrolls down
                            flush(force = false)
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
                    Text("Waiting for browser frame…", style = Theme.monoLabel.copy(color = ColTextFaint))
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Box(
                    modifier = Modifier
                        .weight(1f)
                        .clip(RoundedCornerShape(8.dp))
                        .background(ColRaised)
                        .border(1.dp, ColBorder, RoundedCornerShape(8.dp))
                        .padding(horizontal = 10.dp, vertical = 9.dp),
                ) {
                    if (typeDraft.isEmpty()) {
                        Text("Type into focused field…", color = ColTextFaint, fontSize = 13.sp)
                    }
                    BasicTextField(
                        value = typeDraft,
                        onValueChange = { typeDraft = it },
                        singleLine = true,
                        textStyle = Theme.body.copy(color = ColTextBright, fontSize = 13.sp),
                        cursorBrush = SolidColor(ColSky),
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
                            sendInput(payload, if (t.isEmpty()) "Enter" else "Typed")
                        }),
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                TakeoverAction("↵") {
                    val t = typeDraft
                    typeDraft = ""
                    val payload = if (t.isEmpty()) {
                        buildJsonObject { put("type", JsonPrimitive("key")); put("key", JsonPrimitive("Enter")) }
                    } else {
                        buildJsonObject { put("type", JsonPrimitive("type")); put("text", JsonPrimitive(t)); put("submit", JsonPrimitive(true)) }
                    }
                    sendInput(payload, "Sent")
                }
                TakeoverAction("⌫") { sendInput(buildJsonObject { put("type", JsonPrimitive("key")); put("key", JsonPrimitive("Backspace")) }, "Backspace") }
                TakeoverAction("↑") {
                    sendInput(buildJsonObject {
                        put("type", JsonPrimitive("wheel")); put("nx", JsonPrimitive(0.5)); put("ny", JsonPrimitive(0.5)); put("deltaY", JsonPrimitive(-420.0))
                    }, "Scroll up")
                }
                TakeoverAction("↓") {
                    sendInput(buildJsonObject {
                        put("type", JsonPrimitive("wheel")); put("nx", JsonPrimitive(0.5)); put("ny", JsonPrimitive(0.5)); put("deltaY", JsonPrimitive(420.0))
                    }, "Scroll down")
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    text = statusText,
                    style = Theme.monoLabel.copy(fontSize = 11.sp, color = if (statusIsError) ColError else ColTextFaint),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                Text(
                    text = if (browserOpen) "interactive" else "snapshot",
                    style = Theme.monoLabel.copy(fontSize = 11.sp, color = if (browserOpen) ColTextDim else ColTextFaint),
                )
            }
            Spacer(Modifier.height(2.dp))
        }
    }
}

@Composable
private fun TakeoverAction(label: String, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(ColRaised)
            .border(1.dp, ColBorder, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = Theme.monoLabel.copy(color = ColSky, fontSize = 12.sp))
    }
}
