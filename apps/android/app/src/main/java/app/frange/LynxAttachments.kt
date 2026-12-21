package app.frange

import android.Manifest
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
        owner.lifecycleScope.launch {
            val refs = JSONArray()
            try {
                withContext(Dispatchers.IO) {
                    val host = checkNotNull(FrangeHostModule.stored(owner, "interfrange.bridge.url"))
                    val client = BridgeClient(host, checkNotNull(TokenStore.load(owner)))
                    for (uri in uris) {
                        val file = read(uri)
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

    private fun read(uri: Uri): Attachment {
        val resolver = owner.contentResolver
        val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)
            ?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "file"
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
        if (!mime.startsWith("image/")) return Attachment.make(name, mime, data)
        val prepared = ImagePrep.prepare(resolver, uri, name, mime, data)
        return Attachment.make(prepared.name, prepared.mime, prepared.data)
    }

    private fun complete(files: JSONArray = JSONArray(), error: String? = null) {
        capture?.delete()
        capture = null
        val done = callback
        callback = null
        done?.invoke(JSONObject().put("files", files).put("error", error).toString())
    }
}
