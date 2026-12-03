package app.frange.kit

import java.net.URI

data class Pairing(val baseURL: String, val token: String) {
    companion object {
        /** Returns a normalized `scheme://host[:port]` origin, or null. */
        fun normalizeBaseURL(input: String): String? {
            val trimmed = input.trim()
            if (trimmed.isEmpty()) return null
            val uri = try {
                URI(if (trimmed.contains("://")) trimmed else "http://$trimmed")
            } catch (_: Exception) {
                return null
            }
            val scheme = uri.scheme?.lowercase()
            if (scheme != "http" && scheme != "https") return null
            val host = uri.host ?: return null
            if (host.isEmpty()) return null
            if (uri.userInfo != null) return null
            if (uri.port != -1 && uri.port !in 1..65535) return null
            val port = if (uri.port == -1) 8787 else uri.port
            return "$scheme://$host:$port"
        }

        /** Parses `hermescompanion://pair?…`, `hc://pair?…` or `http(s)://…/#pair=…` links. */
        fun parse(text: String): Pairing? {
            val trimmed = text.trim()
            val uri = try {
                URI(trimmed)
            } catch (_: Exception) {
                return null
            }
            val scheme = uri.scheme?.lowercase() ?: return null
            if (scheme == "hermescompanion" || scheme == "hc") {
                if (uri.host != "pair") return null
                val params = uri.rawQuery?.split('&')
                    ?.mapNotNull {
                        val idx = it.indexOf('=')
                        if (idx < 0) null else it.substring(0, idx) to decode(it.substring(idx + 1))
                    }?.toMap() ?: return null
                val baseURL = params["host"]?.let { normalizeBaseURL(it) } ?: return null
                val token = params["token"]
                if (token.isNullOrEmpty()) return null
                return Pairing(baseURL, token)
            }

            if (scheme != "http" && scheme != "https") return null
            val fragment = uri.rawFragment ?: return null
            if (!fragment.startsWith("pair=")) return null
            val token = decode(fragment.substring(5))
            if (token.isEmpty()) return null
            val baseURL = normalizeBaseURL(trimmed) ?: return null
            return Pairing(baseURL, token)
        }

        /** RFC 3986 percent-decoding; unlike URLDecoder, '+' stays a plus sign. */
        private fun decode(value: String): String {
            val out = java.io.ByteArrayOutputStream()
            var i = 0
            while (i < value.length) {
                val c = value[i]
                if (c == '%' && i + 2 < value.length) {
                    val hex = value.substring(i + 1, i + 3).toIntOrNull(16)
                    if (hex != null) {
                        out.write(hex)
                        i += 3
                        continue
                    }
                }
                out.write(c.toString().toByteArray(Charsets.UTF_8))
                i += 1
            }
            return String(out.toByteArray(), Charsets.UTF_8)
        }
    }
}
