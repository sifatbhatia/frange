package app.frange.kit

import java.net.URLDecoder

/**
 * A `frange-media:<id>?n=<name>&t=<mime>&s=<bytes>` link — what the bridge emits
 * in place of a deliverable `MEDIA:<path>` tag. Pure value: parsing and labels
 * are unit-testable without Android.
 */
data class MediaRef(val id: String, val name: String, val mime: String, val size: Long) {
    val isImage get() = mime.startsWith("image/")
    val isAudio get() = mime.startsWith("audio/")

    companion object {
        /** Whole-line media tag: `![n](frange-media:id?…)` (embed) or `[n](…)` (link). */
        private val TAG_LINE =
            Regex("^(?<embed>!)?\\[(?<name>[^]]*)]\\((?<url>frange-media:[^)\\s]+)\\)\\s*$")

        /** A line that is exactly one frange-media tag → (name, ref, embed). */
        fun tagLine(line: String): Triple<String, MediaRef, Boolean>? {
            val m = TAG_LINE.matchEntire(line.trim()) ?: return null
            var ref = parse(m.groups["url"]!!.value) ?: return null
            val label = m.groups["name"]!!.value
            // A bare historical `frange-media:<id>` carries no params: the markdown label is
            // the only place the filename survives — use it for the name and the MIME fallback.
            if (label.isNotEmpty() && ref.name == ref.id) {
                ref = ref.copy(
                    name = label,
                    mime = if (ref.mime == "application/octet-stream") inferMime(label) ?: ref.mime else ref.mime,
                )
            }
            val name = label.ifEmpty { ref.name }
            return Triple(name, ref, m.groups["embed"] != null)
        }

        fun parse(url: String): MediaRef? {
            if (!url.startsWith("frange-media:")) return null
            val id = url.removePrefix("frange-media:").substringBefore('?')
            if (id.isEmpty()) return null
            val params = url.substringAfter('?', "")
                .split('&')
                .filter { it.contains('=') }
                .associate { it.substringBefore('=') to decode(it.substringAfter('=')) }
            val name = params["n"]?.ifEmpty { null } ?: id
            val rawMime = params["t"] ?: "application/octet-stream"
            return MediaRef(
                id = id,
                name = name,
                mime = if (rawMime == "application/octet-stream") inferMime(name) ?: rawMime else rawMime,
                size = params["s"]?.toLongOrNull() ?: -1,
            )
        }

        private val EXT_MIME = mapOf(
            // images
            "png" to "image/png", "jpg" to "image/jpeg", "jpeg" to "image/jpeg",
            "gif" to "image/gif", "webp" to "image/webp", "heic" to "image/heic",
            "heif" to "image/heif", "avif" to "image/avif", "bmp" to "image/bmp",
            // audio
            "mp3" to "audio/mpeg", "wav" to "audio/wav", "m4a" to "audio/mp4",
            "ogg" to "audio/ogg", "opus" to "audio/opus", "flac" to "audio/flac",
            // video
            "mp4" to "video/mp4", "mov" to "video/quicktime", "webm" to "video/webm",
            "mkv" to "video/x-matroska",
            // documents
            "pdf" to "application/pdf",
        )

        /** MIME for a bare ref whose `t` param is missing, inferred from the file extension. */
        fun inferMime(name: String): String? {
            if ('.' !in name) return null
            return EXT_MIME[name.substringAfterLast('.').lowercase()]
        }

        private fun decode(s: String): String = try { URLDecoder.decode(s, "UTF-8") } catch (_: Exception) { s }

        fun formatBytes(bytes: Long): String = when {
            bytes < 0 -> ""
            bytes < 1024 -> "$bytes B"
            bytes < 1024 * 1024 -> "%.1f KB".format(bytes / 1024.0)
            else -> "%.1f MB".format(bytes / (1024.0 * 1024.0))
        }
    }
}
