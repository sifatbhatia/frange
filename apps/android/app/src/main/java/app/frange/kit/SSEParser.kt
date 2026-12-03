package app.frange.kit

/** Incremental SSE parser: feed bytes, get complete `data:` payloads back. */
class SSEParser {
    private val lineBytes = mutableListOf<Byte>()
    private val dataLines = mutableListOf<String>()
    private var previousWasCR = false

    fun feed(byte: Byte): ByteArray? {
        val wasCR = previousWasCR
        previousWasCR = byte.toInt() == 13
        if (wasCR && byte.toInt() == 10) return null
        if (byte.toInt() != 10 && byte.toInt() != 13) {
            lineBytes.add(byte)
            return null
        }
        val line = String(lineBytes.toByteArray(), Charsets.UTF_8)
        lineBytes.clear()
        return feed(line)
    }

    fun feed(bytes: ByteArray): List<ByteArray> {
        val out = mutableListOf<ByteArray>()
        for (b in bytes) feed(b)?.let { out.add(it) }
        return out
    }

    fun feed(line: String): ByteArray? {
        val clean = if (line.endsWith("\r")) line.dropLast(1) else line
        if (clean.isEmpty()) {
            if (dataLines.isEmpty()) return null
            val payload = dataLines.joinToString("\n").toByteArray(Charsets.UTF_8)
            dataLines.clear()
            return payload
        }
        if (clean == "data") {
            dataLines.add("")
        } else if (clean.startsWith("data:")) {
            var value = clean.substring(5)
            if (value.startsWith(" ")) value = value.substring(1)
            dataLines.add(value)
        }
        return null
    }
}
