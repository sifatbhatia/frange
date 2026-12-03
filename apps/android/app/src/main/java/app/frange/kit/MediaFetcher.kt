package app.frange.kit

import android.content.Context
import android.util.LruCache
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.OkHttpClient
import okhttp3.Request
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Fetcher for `frange-media:<id>` files — `GET <bridge>/api/media/<id>` with the
 * pairing bearer token. Process-wide singleton (like RunNotifier): PairingModel
 * configures it when the bridge client is set, clears it on disconnect.
 * Memory + small disk cache keyed by media id.
 */
object MediaFetcher {
    @Volatile private var baseURL: String? = null
    @Volatile private var token: String? = null
    @Volatile private var cacheDir: File? = null

    fun configure(baseURL: String, token: String, context: Context? = null) {
        this.baseURL = baseURL.trimEnd('/')
        this.token = token
        context?.let { cacheDir = File(it.cacheDir, "media") }
    }

    fun clear() {
        baseURL = null; token = null; cacheDir = null
        memory.evictAll()
    }

    /** Authenticated media URL — used by MediaPlayer/ACTION_VIEW callers. */
    fun url(id: String): String? = baseURL?.let { "$it/api/media/$id" }
    fun authHeader(): String? = token?.let { "Bearer $it" }
    val configured: Boolean get() = baseURL != null && token != null

    private val client = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .build()

    private val memory = object : LruCache<String, ByteArray>(16 * 1024 * 1024) {
        override fun sizeOf(key: String, value: ByteArray) = value.size
    }

    private fun diskFile(id: String): File? =
        cacheDir?.let { File(it.apply { mkdirs() }, id) }

    /** Bytes for the media id: memory → disk → network. Null when unpaired/failed. */
    suspend fun bytes(id: String): ByteArray? = withContext(Dispatchers.IO) {
        memory.get(id)?.let { return@withContext it }
        diskFile(id)?.takeIf { it.isFile }?.let { f ->
            val b = f.readBytes()
            if (b.size <= 16 * 1024 * 1024) memory.put(id, b)
            return@withContext b
        }
        val url = url(id) ?: return@withContext null
        val req = Request.Builder().url(url)
            .header("Authorization", authHeader() ?: return@withContext null)
            .get().build()
        try {
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@withContext null
                val b = res.body.bytes()
                if (b.size <= 16 * 1024 * 1024) memory.put(id, b)
                diskFile(id)?.writeBytes(b)
                b
            }
        } catch (_: Exception) { null }
    }

    /** Stream the file to a destination (chat-open downloads: no memory cache). */
    suspend fun file(id: String, name: String, into: File): File? = withContext(Dispatchers.IO) {
        val url = url(id) ?: return@withContext null
        val safe = name.replace(Regex("[^\\w.()-]"), "_").ifEmpty { id }
        val out = File(into.apply { mkdirs() }, "$id-$safe")
        diskFile(id)?.takeIf { it.isFile }?.let {
            it.copyTo(out, overwrite = true)
            return@withContext out
        }
        val req = Request.Builder().url(url)
            .header("Authorization", authHeader() ?: return@withContext null)
            .get().build()
        try {
            client.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return@withContext null
                res.body.byteStream().use { input ->
                    out.outputStream().use { input.copyTo(it) }
                }
                out
            }
        } catch (_: Exception) { null }
    }
}
