package app.frange.kit

import android.content.ContentResolver
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.ImageDecoder
import android.net.Uri
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import kotlin.math.max
import kotlin.math.roundToInt

/**
 * Shrinks attached images before upload: the gateway accepts only
 * png/jpeg/gif/webp for vision, and full-resolution originals are slow.
 * GIFs and small PNG/WebP pass through untouched (screenshots stay crisp);
 * everything else that decodes (JPEG, HEIC, AVIF, big PNG…) is re-encoded
 * at <= 2048 px on the long edge as JPEG q85 (PNG when it has alpha).
 */
object ImagePrep {
    const val MAX_EDGE = 2048
    const val KEEP_MAX_BYTES = 1536 * 1024
    const val JPEG_QUALITY = 85

    enum class Plan { Keep, Transcode }

    /** Pure decision: keep the original bytes or transcode. size -1 = unknown. */
    fun plan(mime: String, name: String, width: Int, height: Int, bytes: Int): Plan = when {
        isGif(mime, name) -> Plan.Keep
        isPngOrWebp(mime, name) &&
            width in 1..MAX_EDGE && height in 1..MAX_EDGE && bytes <= KEEP_MAX_BYTES -> Plan.Keep
        else -> Plan.Transcode
    }

    fun outputName(name: String, png: Boolean): String {
        val base = if ('.' in name) name.substringBeforeLast('.') else name
        return "$base.${if (png) "png" else "jpg"}"
    }

    fun outputMime(png: Boolean): String = if (png) "image/png" else "image/jpeg"

    private fun isGif(mime: String, name: String) =
        mime.equals("image/gif", true) || name.endsWith(".gif", true)

    private fun isPngOrWebp(mime: String, name: String) =
        mime.equals("image/png", true) || mime.equals("image/webp", true) ||
            name.endsWith(".png", true) || name.endsWith(".webp", true)

    /** Cheap bounds probe for png/webp keep-decisions (returns -1,-1 if undecodable). */
    private fun probe(data: ByteArray): Pair<Int, Int> {
        val options = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeByteArray(data, 0, data.size, options)
        return options.outWidth to options.outHeight
    }

    /** Result of [prepare]; `asFile` means send the bytes untouched, not as an image part. */
    data class Prepared(val name: String, val mime: String, val data: ByteArray)

    fun prepare(resolver: ContentResolver, uri: Uri?, name: String, mime: String, data: ByteArray): Prepared {
        val (w, h) = probe(data)
        when (plan(mime, name, w, h, data.size)) {
            Plan.Keep -> return Prepared(name, mime, data)
            Plan.Transcode -> {
                val bitmap = try {
                    val decode: (ImageDecoder.Source) -> Bitmap = { src ->
                        ImageDecoder.decodeBitmap(src) { decoder, info, _ ->
                            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
                            val edge = max(info.size.width, info.size.height)
                            if (edge > MAX_EDGE) {
                                val scale = MAX_EDGE.toDouble() / edge
                                decoder.setTargetSize(
                                    max(1, (info.size.width * scale).roundToInt()),
                                    max(1, (info.size.height * scale).roundToInt()),
                                )
                            }
                        }
                    }
                    if (uri != null) {
                        runCatching { decode(ImageDecoder.createSource(resolver, uri)) }
                            .getOrElse { decode(ImageDecoder.createSource(ByteBuffer.wrap(data))) }
                    } else {
                        decode(ImageDecoder.createSource(ByteBuffer.wrap(data)))
                    }
                } catch (e: Exception) {
                    // Not really an image (or an unsupported codec): send it as a plain file.
                    return Prepared(name, "application/octet-stream", data)
                }
                val png = bitmap.hasAlpha()
                val out = ByteArrayOutputStream()
                bitmap.compress(if (png) Bitmap.CompressFormat.PNG else Bitmap.CompressFormat.JPEG, JPEG_QUALITY, out)
                return Prepared(outputName(name, png), outputMime(png), out.toByteArray())
            }
        }
    }
}
