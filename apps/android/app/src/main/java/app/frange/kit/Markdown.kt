package app.frange.kit

sealed interface MarkdownBlock {
    data class Paragraph(val text: String) : MarkdownBlock
    data class Heading(val level: Int, val text: String) : MarkdownBlock
    /** [closed] is false while the message ends inside an open fence (streaming). */
    data class Code(val language: String, val text: String, val closed: Boolean = true) : MarkdownBlock
    data class Quote(val text: String) : MarkdownBlock
    data class UnorderedList(val items: List<String>) : MarkdownBlock
    data class OrderedList(val start: Int, val items: List<String>) : MarkdownBlock
    data class Table(val header: List<String>, val rows: List<List<String>>) : MarkdownBlock
    /** A line that is exactly one `frange-media:` image/link tag. */
    data class Media(val name: String, val ref: MediaRef, val embed: Boolean) : MarkdownBlock
    data object Rule : MarkdownBlock
}

object Markdown {
    private val fence = Regex("^\\s*(```+|~~~+)\\s*([\\w+#.-]*)\\s*$")
    private val heading = Regex("^(#{1,6})\\s+(.*?)\\s*#*\\s*$")
    private val rule = Regex("^\\s*([-*_])(\\s*\\1){2,}\\s*$")
    private val tableSeparator = Regex("^\\s*\\|?\\s*:?-{2,}:?\\s*(\\|\\s*:?-{2,}:?\\s*)*\\|?\\s*$")
    private val quote = Regex("^\\s*>\\s?(.*)$")
    private val unordered = Regex("^\\s*[-*+]\\s+(.*)$")
    private val ordered = Regex("^\\s*(\\d+)[.)]\\s+(.*)$")
    private val continuation = Regex("^\\s{2,}\\S")

    fun parse(source: String): List<MarkdownBlock> {
        val lines = source.replace("\r\n", "\n").replace("\r", "\n").split("\n")
        val blocks = mutableListOf<MarkdownBlock>()
        var i = 0

        fun hasTable(at: Int): Boolean =
            at + 1 < lines.size && lines[at].contains("|") && tableSeparator.matches(lines[at + 1])

        fun startsBlock(at: Int): Boolean {
            val line = lines[at]
            return hasTable(at) || MediaRef.tagLine(line) != null ||
                fence.containsMatchIn(line) || heading.containsMatchIn(line) || rule.matches(line) ||
                quote.matches(line) || unordered.matches(line) || ordered.matches(line)
        }

        while (i < lines.size) {
            val line = lines[i]
            if (line.trim().isEmpty()) {
                i += 1
                continue
            }

            val fenceMatch = fence.find(line)
            val headingMatch = heading.find(line)
            val quoteMatch = quote.find(line)
            val unorderedMatch = unordered.find(line)
            val orderedMatch = ordered.find(line)

            val mediaTag = MediaRef.tagLine(line)
            if (mediaTag != null) {
                blocks.add(MarkdownBlock.Media(mediaTag.first, mediaTag.second, mediaTag.third))
                i += 1
            } else if (fenceMatch != null) {
                val marker = fenceMatch.groupValues[1]
                val language = fenceMatch.groupValues[2]
                i += 1
                val start = i
                while (i < lines.size) {
                    val candidate = lines[i].trim()
                    if (candidate.length >= marker.length && candidate.all { it == marker[0] }) break
                    i += 1
                }
                blocks.add(
                    MarkdownBlock.Code(language, lines.subList(start, i).joinToString("\n"), closed = i < lines.size)
                )
                if (i < lines.size) i += 1
            } else if (headingMatch != null) {
                blocks.add(MarkdownBlock.Heading(headingMatch.groupValues[1].length, headingMatch.groupValues[2]))
                i += 1
            } else if (rule.matches(line)) {
                blocks.add(MarkdownBlock.Rule)
                i += 1
            } else if (hasTable(i)) {
                i += 2
                val rows = mutableListOf<List<String>>()
                while (i < lines.size && lines[i].contains("|")) {
                    rows.add(splitRow(lines[i]))
                    i += 1
                }
                blocks.add(MarkdownBlock.Table(splitRow(line), rows))
            } else if (quoteMatch != null) {
                val text = mutableListOf<String>()
                while (i < lines.size) {
                    val m = quote.find(lines[i]) ?: break
                    text.add(m.groupValues[1])
                    i += 1
                }
                blocks.add(MarkdownBlock.Quote(text.joinToString("\n")))
            } else if (unorderedMatch != null || orderedMatch != null) {
                val number = orderedMatch?.groupValues?.get(1)?.toIntOrNull()
                val items = mutableListOf<String>()
                while (i < lines.size && lines[i].trim().isNotEmpty() && !rule.matches(lines[i])) {
                    val u = unordered.find(lines[i])
                    val o = ordered.find(lines[i])
                    val m = if (number == null) u else o
                    if (m != null) {
                        items.add(m.groupValues[if (number == null) 1 else 2])
                    } else if (items.isNotEmpty() && !startsBlock(i) && continuation.containsMatchIn(lines[i])) {
                        items[items.size - 1] = items.last() + "\n" + lines[i].trim()
                    } else {
                        break
                    }
                    i += 1
                }
                blocks.add(
                    number?.let { MarkdownBlock.OrderedList(it, items) }
                        ?: MarkdownBlock.UnorderedList(items)
                )
            } else {
                val start = i
                i += 1
                while (i < lines.size && lines[i].trim().isNotEmpty() && !startsBlock(i)) i += 1
                blocks.add(MarkdownBlock.Paragraph(lines.subList(start, i).joinToString("\n")))
            }
        }

        return blocks
    }

    private fun splitRow(line: String): List<String> {
        var row = line.trim()
        if (row.startsWith("|")) row = row.substring(1)
        if (row.endsWith("|")) row = row.dropLast(1)
        return row.split("|").map { it.trim() }
    }
}
