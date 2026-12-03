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
            val ref = parse(m.groups["url"]!!.value) ?: return null
            val name = m.groups["name"]!!.value.ifEmpty { ref.name }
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
            return MediaRef(
                id = id,
                name = params["n"]?.ifEmpty { null } ?: id,
                mime = params["t"] ?: "application/octet-stream",
                size = params["s"]?.toLongOrNull() ?: -1,
            )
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
