package app.frange.ui

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.rememberTransformableState
import androidx.compose.foundation.gestures.transformable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import app.frange.kit.MarkdownBlock
import app.frange.kit.MediaFetcher
import app.frange.kit.MediaRef
import app.frange.mobile.R
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

/** `frange-media:` block: image (tap → viewer), audio (inline player), else a file chip. */
@Composable
fun MediaBlock(block: MarkdownBlock.Media) {
    val ref = block.ref
    when {
        ref.isImage -> MediaImage(ref, block.name)
        ref.isAudio -> MediaAudioRow(ref)
        else -> MediaFileRow(ref)
    }
}

// ── shared actions ───────────────────────────────────────────────────────────

private suspend fun downloadToCache(context: Context, ref: MediaRef): File? =
    MediaFetcher.file(ref.id, ref.name, File(context.cacheDir, "media/open"))

private fun openExternally(context: Context, file: File, mime: String): Boolean {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    val intent = Intent(Intent.ACTION_VIEW)
        .setDataAndType(uri, mime)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    return try {
        context.startActivity(intent); true
    } catch (_: ActivityNotFoundException) { false }
      catch (_: IllegalArgumentException) { false }
}

private fun shareFile(context: Context, file: File, mime: String, name: String) {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    val intent = Intent(Intent.ACTION_SEND)
        .setType(mime)
        .putExtra(Intent.EXTRA_STREAM, uri)
        .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    try {
        context.startActivity(Intent.createChooser(intent, name))
    } catch (_: Exception) { /* no configured root / no handler — nothing to do */ }
}

/** Save bytes into a document the user picked (CreateDocument result uri). */
private suspend fun saveToUri(context: Context, ref: MediaRef, uri: android.net.Uri): Boolean {
    val b = MediaFetcher.bytes(ref.id) ?: return false
    return try {
        context.contentResolver.openOutputStream(uri)?.use { it.write(b); true } == true
    } catch (_: Exception) { false }
}

@Composable
private fun rememberSaver(onDone: (Boolean) -> Unit): (MediaRef) -> Unit {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var pending by remember { mutableStateOf<MediaRef?>(null) }
    val launcher = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("*/*")
    ) { uri ->
        val ref = pending
        pending = null
        if (uri != null && ref != null) scope.launch { onDone(saveToUri(context, ref, uri)) }
    }
    return { ref -> pending = ref; launcher.launch(ref.name) }
}

@Composable
private fun ErrorLine(name: String) {
    Text("Couldn't load $name", style = Theme.monoLabel.copy(color = Theme.textFaint))
}

// ── image ────────────────────────────────────────────────────────────────────

@Composable
private fun MediaImage(ref: MediaRef, label: String) {
    val context = LocalContext.current
    // Keep loading separate from a failed fetch, otherwise null spins forever.
    val result by produceState<Pair<Boolean, ByteArray?>>(false to null, ref.id) {
        value = true to MediaFetcher.bytes(ref.id)
    }
    val (finished, bytes) = result
    when (val b = bytes) {
        null -> if (finished) ErrorLine(ref.name) else Blocks(Modifier.padding(4.dp))
        else -> {
            val bmp = remember(b) {
                // Downsample to ~2× screen width: full-res photos decode huge.
                val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(b, 0, b.size, opts)
                val target = context.resources.displayMetrics.widthPixels * 2
                var sample = 1
                while (opts.outWidth / (sample * 2) >= target) sample *= 2
                BitmapFactory.decodeByteArray(
                    b, 0, b.size,
                    BitmapFactory.Options().apply { inSampleSize = sample },
                )
            }
            // Keep an unsupported image available to open or save externally.
            if (bmp == null) { MediaFileRow(ref); return }
            var viewer by remember { mutableStateOf(false) }
            Column {
                Image(
                    bitmap = bmp.asImageBitmap(),
                    contentDescription = label,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 480.dp)
                        .clip(RoundedCornerShape(10.dp))
                        .border(1.dp, Theme.border, RoundedCornerShape(10.dp))
                        .clickable { viewer = true },
                )
                Text(
                    "$label · ${MediaRef.formatBytes(ref.size)}",
                    style = Theme.monoLabel.copy(color = Theme.textFaint),
                    modifier = Modifier.padding(top = 4.dp),
                )
            }
            if (viewer) MediaViewer(listOf(ref), bmp) { viewer = false }
        }
    }
}

@Composable
internal fun MessageMedia(refs: List<MediaRef>) {
    val photos = refs.filter { it.isImage }
    for (ref in refs) {
        if (ref.isImage && photos.size > 1) {
            if (ref == photos.first()) PhotoStack(photos)
        } else MediaBlock(MarkdownBlock.Media(ref.name, ref, ref.isImage))
    }
}

private data class Photo(val bitmap: Bitmap? = null, val loading: Boolean = true)

@Composable
private fun loadPhoto(ref: MediaRef, target: Int): Photo {
    val result by produceState(Photo(), ref.id, target) {
        val bitmap = withContext(Dispatchers.IO) {
            val bytes = MediaFetcher.bytes(ref.id) ?: return@withContext null
            val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
            options.inJustDecodeBounds = false
            options.inSampleSize = 1
            while (maxOf(options.outWidth, options.outHeight) / (options.inSampleSize * 2) >= target) {
                options.inSampleSize *= 2
            }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, options)
        }
        value = Photo(bitmap, false)
    }
    return result
}

@Composable
private fun PhotoStack(photos: List<MediaRef>) {
    var open by remember(photos) { mutableStateOf(false) }
    val shape = RoundedCornerShape(14.dp)
    Box(Modifier.size(186.dp, 162.dp).semantics { contentDescription = "${photos.size} photos" }
        .clickable(onClickLabel = "Open gallery") { open = true }) {
        for (index in minOf(2, photos.lastIndex) downTo 0) {
            val photo = loadPhoto(photos[index], 600)
            Box(Modifier.offset((index * 7).dp, (14 - index * 6).dp).size(170.dp, 148.dp)
                .clip(shape).background(Theme.raised).border(1.dp, Theme.borderStrong, shape)) {
                if (photo.bitmap != null) {
                    Image(photo.bitmap.asImageBitmap(), null, Modifier.fillMaxSize(),
                        alignment = Alignment.TopCenter, contentScale = ContentScale.Crop)
                } else if (index == 0) {
                    if (photo.loading) Blocks(Modifier.align(Alignment.Center))
                    else Text("Open photos", style = Theme.body, modifier = Modifier.align(Alignment.Center))
                }
                if (index > 0) Box(Modifier.fillMaxSize().background(Color(0x44000000)))
                else Text("${photos.size} photos", color = Color.White, fontSize = 12.sp,
                    modifier = Modifier.align(Alignment.BottomEnd).padding(9.dp)
                        .background(Color(0xBB101010), RoundedCornerShape(16.dp)).padding(horizontal = 10.dp, vertical = 5.dp))
            }
        }
    }
    if (open) MediaViewer(photos) { open = false }
}

/** Only the current page owns the zoom gesture. At 1x the pager owns horizontal drags. */
@Composable
private fun MediaViewer(photos: List<MediaRef>, single: Bitmap? = null, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val pager = rememberPagerState { photos.size }
    val ref = photos[pager.currentPage]
    val target = context.resources.displayMetrics.widthPixels * 2
    val ink = Color(0xFFEFEBDF)
    var notice by remember { mutableStateOf<String?>(null) }
    val save = rememberSaver { ok -> notice = if (ok) "Saved" else "Save failed" }

    Dialog(
        onDismissRequest = onClose,
        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
    ) {
        Column(Modifier.fillMaxSize().background(Color(0xFF0D0C0B)).safeDrawingPadding()) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(if (photos.size > 1) "${pager.currentPage + 1} / ${photos.size}" else ref.name,
                    style = Theme.monoLabel, color = ink, maxLines = 1, modifier = Modifier.weight(1f))
                if (notice != null) {
                    Text(notice!!, style = Theme.monoLabel, color = ink)
                    Box(Modifier.width(10.dp))
                }
                InterfrangeIconAction(
                    icon = R.drawable.ic_download,
                    label = "Save",
                    onClick = { save(ref) },
                    tint = ink,
                )
                InterfrangeIconAction(
                    icon = R.drawable.ic_share,
                    label = "Share",
                    onClick = {
                        scope.launch {
                            downloadToCache(context, ref)?.let { shareFile(context, it, ref.mime, ref.name) }
                        }
                    },
                    tint = ink,
                )
                InterfrangeIconAction(
                    icon = R.drawable.ic_close,
                    label = "Close",
                    onClick = onClose,
                    tint = ink,
                )
            }
            HorizontalPager(state = pager, modifier = Modifier.fillMaxSize()) { page ->
                val item = photos[page]
                val photo = if (single != null) Photo(single, false) else loadPhoto(item, target)
                var scale by remember { mutableFloatStateOf(1f) }
                var offset by remember { mutableStateOf(Offset.Zero) }
                val transform = rememberTransformableState { zoom, pan, _ ->
                    scale = (scale * zoom).coerceIn(1f, 8f)
                    offset = if (scale > 1f) offset + pan else Offset.Zero
                }
                Box(Modifier.fillMaxSize()
                    .transformable(state = transform, canPan = { scale > 1f })
                    .pointerInput(Unit) {
                        detectTapGestures(
                            onDoubleTap = {
                                if (scale > 1f) { scale = 1f; offset = Offset.Zero }
                                else scale = 2.5f
                            },
                        )
                    },
                contentAlignment = Alignment.Center,
            ) {
                if (photo.loading) Blocks(Modifier)
                else if (photo.bitmap == null) Text("Could not load ${item.name}", color = ink)
                else Image(
                    bitmap = photo.bitmap.asImageBitmap(),
                    contentDescription = item.name,
                    contentScale = ContentScale.Fit,
                    modifier = Modifier
                        .fillMaxSize()
                        .graphicsLayer {
                            scaleX = scale; scaleY = scale
                            translationX = offset.x; translationY = offset.y
                        },
                )
                }
            }
        }
    }
}

// ── audio ────────────────────────────────────────────────────────────────────

@Composable
private fun MediaAudioRow(ref: MediaRef) {
    val context = LocalContext.current
    var playing by remember { mutableStateOf(false) }
    var position by remember { mutableIntStateOf(0) }
    var duration by remember { mutableIntStateOf(-1) }
    var failed by remember { mutableStateOf(false) }
    // A fully cached copy plays straight from disk — the only source a `local-` send has.
    val cached = remember(ref.id) { MediaFetcher.cachedFile(ref.id) }
    val url = MediaFetcher.url(ref.id)
    val auth = MediaFetcher.authHeader()
    val player = remember { android.media.MediaPlayer() }

    DisposableEffect(ref.id) {
        onDispose { runCatching { player.release() } }
    }
    LaunchedEffect(playing) {
        while (playing && !failed) {
            runCatching { position = player.currentPosition }
            delay(500)
        }
    }
    if (failed || (cached == null && (url == null || auth == null))) { ErrorLine(ref.name); return }

    fun time(ms: Int): String {
        if (ms < 0) return "--:--"
        val s = ms / 1000
        return "%d:%02d".format(s / 60, s % 60)
    }

    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(Theme.bg)
            .border(1.dp, Theme.border, RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        InterfrangeAction(
            tint = Theme.accent,
            onClick = {
                if (playing) {
                    player.pause(); playing = false
                } else {
                    runCatching {
                        if (!player.isPlaying && position == 0) {
                            player.reset()
                            if (cached != null) {
                                player.setDataSource(cached.absolutePath)
                            } else {
                                player.setDataSource(context, android.net.Uri.parse(url), mapOf("Authorization" to auth!!))
                            }
                            player.setOnPreparedListener { p ->
                                duration = p.duration; p.start(); playing = true
                            }
                            player.setOnCompletionListener { playing = false; position = 0 }
                            player.setOnErrorListener { _, _, _ -> failed = true; true }
                            player.prepareAsync()
                        } else {
                            player.start(); playing = true
                        }
                    }.onFailure { failed = true }
                }
            },
        ) {
            Text(if (playing) "❚❚" else "▶", style = Theme.monoLabel.copy(color = Theme.accent, fontSize = 14.sp))
        }
        Column(Modifier.weight(1f)) {
            Text(ref.name, style = Theme.monoLabel)
            Slider(
                value = if (duration > 0) position.toFloat() / duration else 0f,
                onValueChange = { f ->
                    if (duration > 0) {
                        position = (f * duration).toInt()
                        runCatching { player.seekTo(position) }
                    }
                },
                colors = SliderDefaults.colors(
                    thumbColor = Theme.accent, activeTrackColor = Theme.accent,
                    inactiveTrackColor = Theme.border,
                ),
            )
        }
        Text("${time(position)} / ${time(duration)}", style = Theme.monoLabel)
    }
}

// ── generic file chip ────────────────────────────────────────────────────────

@Composable
private fun MediaFileRow(ref: MediaRef) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var notice by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    val save = rememberSaver { ok -> notice = if (ok) "Saved" else "Save failed" }

    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(Theme.bg)
            .border(1.dp, Theme.border, RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("📄", style = Theme.monoLabel)
            Box(Modifier.width(10.dp))
            Text(
                ref.name + if (ref.size >= 0) " · ${MediaRef.formatBytes(ref.size)}" else "",
                style = Theme.monoLabel,
                modifier = Modifier.weight(1f),
            )
            if (notice != null) {
                Text(notice!!, style = Theme.monoLabel.copy(color = Theme.textFaint))
                Box(Modifier.width(10.dp))
            }
            InterfrangeAction(
                enabled = !busy,
                onClick = {
                    busy = true
                    scope.launch {
                        val f = downloadToCache(context, ref)
                        notice = when {
                            f == null -> "Couldn't load ${ref.name}"
                            !openExternally(context, f, ref.mime) -> "No app can open ${ref.name}"
                            else -> null
                        }
                        busy = false
                    }
                },
            ) { Text("Open", style = Theme.monoLabel.copy(color = Theme.accent)) }
            Box(Modifier.width(14.dp))
            InterfrangeAction(onClick = { save(ref) }) {
                Text("Save", style = Theme.monoLabel.copy(color = Theme.accent))
            }
        }
    }
}
