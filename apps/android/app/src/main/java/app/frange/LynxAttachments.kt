package app.frange

import android.Manifest
import android.app.AlertDialog
import android.media.MediaExtractor
import android.media.MediaFormat
import android.media.MediaMetadataRetriever
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.effect.Presentation
import androidx.media3.transformer.Composition
import androidx.media3.transformer.EditedMediaItem
import androidx.media3.transformer.Effects
import androidx.media3.transformer.ExportException
import androidx.media3.transformer.ExportResult
import androidx.media3.transformer.Transformer
import android.net.Uri
import android.provider.OpenableColumns
import androidx.activity.ComponentActivity
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.FileProvider
import androidx.lifecycle.lifecycleScope
import app.frange.bridge.BridgeClient
import app.frange.kit.ImagePrep
import app.frange.kit.MediaFetcher
import app.frange.store.Attachment
import app.frange.store.TokenStore
import com.lynx.react.bridge.Callback
import java.io.File
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume
import org.json.JSONArray
import org.json.JSONObject

/** Keep file data outside the JS heap. Only bridge upload references cross the boundary. */
internal class LynxAttachments(private val owner: ComponentActivity) {
    private var callback: Callback? = null
    private var remaining = 0
    private var capture: File? = null
    private val gallery = owner.registerForActivityResult(
        ActivityResultContracts.PickMultipleVisualMedia(Attachment.MAX_COUNT), ::selected)
    private val files = owner.registerForActivityResult(ActivityResultContracts.OpenMultipleDocuments(), ::selected)
    private val camera = owner.registerForActivityResult(ActivityResultContracts.TakePicture()) { ok ->
        val file = capture
        if (ok && file != null) selected(listOf(cameraUri(file))) else complete()
    }
    private val permission = owner.registerForActivityResult(ActivityResultContracts.RequestPermission()) { allowed ->
        if (!allowed) complete(error = "Camera access is required to take a photo.")
        else try {
            val folder = File(owner.cacheDir, "media/camera").apply { mkdirs() }
            val file = File.createTempFile("photo-", ".jpg", folder)
            capture = file
            camera.launch(cameraUri(file))
        } catch (_: Exception) { complete(error = "Could not open the camera.") }
    }

    private fun cameraUri(file: File) =
        FileProvider.getUriForFile(owner, "${owner.packageName}.fileprovider", file)

    fun pick(source: String, count: Int, done: Callback) {
        if (callback != null || count < 1) {
            done.invoke("""{"error":"Attachment picker is busy or full."}""")
            return
        }
        remaining = count.coerceAtMost(Attachment.MAX_COUNT)
        callback = done
        try {
            when (source) {
                "camera" -> permission.launch(Manifest.permission.CAMERA)
                "gallery" -> gallery.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
                "files" -> files.launch(arrayOf("*/*"))
                else -> complete(error = "Unsupported attachment source.")
            }
        } catch (_: Exception) { complete(error = "No picker available.") }
    }

    private fun selected(uris: List<Uri>) {
        if (uris.isEmpty() || callback == null) return complete()
        if (uris.size > remaining) return complete(error = "Select up to $remaining more files.")
        val names = uris.map(::fileName).toTypedArray()
        val original = BooleanArray(uris.size)
        AlertDialog.Builder(owner)
            .setTitle("Send original for selected files")
            .setMultiChoiceItems(names, original) { _, index, checked -> original[index] = checked }
            .setPositiveButton("Attach") { _, _ -> upload(uris, original) }
            .setNegativeButton("Cancel") { _, _ -> complete() }
            .setOnCancelListener { complete() }
            .show()
    }

    private fun upload(uris: List<Uri>, original: BooleanArray) {
        owner.lifecycleScope.launch {
            val refs = JSONArray()
            try {
                withContext(Dispatchers.IO) {
                    val host = checkNotNull(FrangeHostModule.stored(owner, "interfrange.bridge.url"))
                    val client = BridgeClient(host, checkNotNull(TokenStore.load(owner)))
                    for ((index, uri) in uris.withIndex()) {
                        val file = read(uri, original[index])
                        val id = client.upload(file.name, file.mimeType, file.data)
                        val local = "local-${file.id}"
                        MediaFetcher.seedLocal(local, file.data)
                        refs.put(JSONObject().put("id", id).put("local", local).put("size", file.data.size)
                            .put("name", file.name).put("mime", file.mimeType))
                    }
                }
                complete(refs)
            } catch (cancel: CancellationException) {
                throw cancel
            } catch (_: Exception) {
                complete(refs, "Could not attach a file. Check its size and the bridge connection.")
            }
        }
    }

    private fun fileName(uri: Uri): String =
        runCatching {
            owner.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
                ?.use { if (it.moveToFirst()) it.getString(0) else null }
        }.getOrNull() ?: "file"

    private suspend fun read(uri: Uri, original: Boolean): Attachment {
        val resolver = owner.contentResolver
        val name = fileName(uri)
        val mime = resolver.getType(uri) ?: "application/octet-stream"
        // The Android bridge encodes a byte array as base64 JSON. Bound peak heap use.
        val limit = (Runtime.getRuntime().maxMemory() / 10).coerceAtMost(Int.MAX_VALUE.toLong())
        val data = checkNotNull(resolver.openInputStream(uri)).use { input ->
            val out = java.io.ByteArrayOutputStream()
            val buffer = ByteArray(65536)
            while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                require(out.size().toLong() + n <= limit)
                out.write(buffer, 0, n)
            }
            out.toByteArray()
        }
        if (original) return Attachment.make(name, mime, data)
        if (mime.startsWith("video/")) return prepareVideo(name, mime, data)
        if (!mime.startsWith("image/")) return Attachment.make(name, mime, data)
        val prepared = ImagePrep.prepare(resolver, uri, name, mime, data)
        return if (prepared.data.size < data.size * 4L / 5 || prepared.mime == "application/octet-stream")
            Attachment.make(prepared.name, prepared.mime, prepared.data)
        else Attachment.make(name, mime, data)
    }

    @OptIn(UnstableApi::class)
    private suspend fun prepareVideo(name: String, mime: String, data: ByteArray): Attachment {
        val original = Attachment.make(name, mime, data)
        if (data.size < 2 * 1024 * 1024 || name.substringAfterLast('.').lowercase() !in setOf("mp4", "mov")) return original
        val input = File.createTempFile("video-source-", ".mp4", owner.cacheDir)
        val output = File(input.parentFile, input.nameWithoutExtension + "-prepared.mp4")
        try {
            input.writeBytes(data)
            val extractor = MediaExtractor()
            val format = try {
                extractor.setDataSource(input.path)
                val formats = (0 until extractor.trackCount).map(extractor::getTrackFormat)
                val video = formats.singleOrNull { it.getString(MediaFormat.KEY_MIME) == MimeTypes.VIDEO_H264 }
                if (formats.size > 2 || formats.any { format ->
                    val kind = format.getString(MediaFormat.KEY_MIME).orEmpty()
                    kind != MimeTypes.VIDEO_H264 && !kind.startsWith("audio/")
                }) null else video
            } finally { extractor.release() }
            if (format == null) return original
            val width = format.getInteger(MediaFormat.KEY_WIDTH)
            val height = format.getInteger(MediaFormat.KEY_HEIGHT)
            val fps = if (format.containsKey(MediaFormat.KEY_FRAME_RATE)) format.getInteger(MediaFormat.KEY_FRAME_RATE) else 0
            val transfer = if (format.containsKey(MediaFormat.KEY_COLOR_TRANSFER)) format.getInteger(MediaFormat.KEY_COLOR_TRANSFER) else 0
            val duration = if (format.containsKey(MediaFormat.KEY_DURATION)) format.getLong(MediaFormat.KEY_DURATION) else 0L
            if (fps > 60 || transfer !in setOf(0, MediaFormat.COLOR_TRANSFER_SDR_VIDEO) ||
                duration <= 0 || data.size * 8_000_000.0 / duration < 5_000_000) return original
            val portrait = width < height
            val scale = minOf((if (portrait) 1080.0 else 1920.0) / width, (if (portrait) 1920.0 else 1080.0) / height)
            if (scale >= 1) return original
            val outWidth = ((width * scale).toInt() / 2 * 2).coerceAtLeast(2)
            val outHeight = ((height * scale).toInt() / 2 * 2).coerceAtLeast(2)
            if (!exportVideo(input, output, outWidth, outHeight)) return original
            if (output.length() <= 0 || output.length() >= data.size * 4L / 5) return original
            val metadata = MediaMetadataRetriever()
            val outputMs = try {
                metadata.setDataSource(output.path)
                metadata.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)?.toLongOrNull()
            } finally { metadata.release() }
            if (outputMs == null || kotlin.math.abs(outputMs - duration / 1000) > 120) return original
            return Attachment.make(name.substringBeforeLast('.') + ".mp4", "video/mp4", output.readBytes())
        } catch (cancel: CancellationException) {
            throw cancel
        } catch (_: Exception) {
            return original
        } finally {
            output.delete()
            input.delete()
        }
    }

    @OptIn(UnstableApi::class)
    private suspend fun exportVideo(source: File, destination: File, width: Int, height: Int): Boolean =
        withTimeoutOrNull(120_000) {
            withContext(Dispatchers.Main.immediate) {
                suspendCancellableCoroutine { continuation ->
                    val item = EditedMediaItem.Builder(MediaItem.fromUri(Uri.fromFile(source)))
                        .setEffects(Effects(emptyList(), listOf(
                            Presentation.createForWidthAndHeight(width, height, Presentation.LAYOUT_SCALE_TO_FIT)
                        )))
                        .build()
                    val transformer = Transformer.Builder(owner)
                        .setVideoMimeType(MimeTypes.VIDEO_H264)
                        .addListener(object : Transformer.Listener {
                            override fun onCompleted(composition: Composition, exportResult: ExportResult) {
                                if (continuation.isActive) continuation.resume(true)
                            }
                            override fun onError(composition: Composition, exportResult: ExportResult, exportException: ExportException) {
                                if (continuation.isActive) continuation.resume(false)
                            }
                        }).build()
                    continuation.invokeOnCancellation { Handler(Looper.getMainLooper()).post { transformer.cancel() } }
                    transformer.start(item, destination.path)
                }
            }
        } ?: false

    private fun complete(files: JSONArray = JSONArray(), error: String? = null) {
        capture?.delete()
        capture = null
        val done = callback
        callback = null
        done?.invoke(JSONObject().put("files", files).put("error", error).toString())
    }
}
