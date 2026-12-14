package app.frange.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.border
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.LinkAnnotation
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextLinkStyles
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.withLink
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import app.frange.kit.Markdown
import app.frange.kit.WebDocument
import app.frange.kit.MarkdownBlock
import app.frange.kit.MediaFetcher
import app.frange.mobile.R
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope

@Composable
fun MarkdownView(text: String, copy: (String) -> Unit, modifier: Modifier = Modifier, live: Boolean = false) {
    // Parse only when the text itself changes: while a reply streams, unrelated rows and
    // recompositions (copy state, scroll rebinding) must not reparse a finished message.
    // While live, deltas are coalesced (~16 Hz) so a long reply is not reparsed per token.
    var shown by remember { mutableStateOf(text) }
    LaunchedEffect(text, live) {
        if (live) {
            kotlinx.coroutines.delay(60)
            shown = text
        } else {
            shown = text
        }
    }
    val blocks = remember(shown) { Markdown.parse(shown) }
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (block in blocks) {
            when (block) {
                is MarkdownBlock.Paragraph -> InlineText(block.text)
                is MarkdownBlock.Heading -> InlineText(
                    block.text,
                    color = Theme.textBright,
                    style = androidx.compose.ui.text.TextStyle(
                        fontWeight = FontWeight.SemiBold,
                        fontSize = if (block.level <= 2) 19.sp else 17.sp,
                    ),
                )
                is MarkdownBlock.Code -> CodeBlock(block, copy)
                is MarkdownBlock.Quote -> Row(
                    Modifier.drawBehind {
                        drawRect(
                            Theme.borderStrong,
                            topLeft = Offset.Zero,
                            size = androidx.compose.ui.geometry.Size(1.dp.toPx(), size.height),
                        )
                    }
                ) {
                    Box(Modifier.padding(start = 10.dp)) { InlineText(block.text, color = Theme.textDim) }
                }
                is MarkdownBlock.UnorderedList -> MarkdownList(block.items, null)
                is MarkdownBlock.OrderedList -> MarkdownList(block.items, block.start)
                is MarkdownBlock.Table -> MarkdownTable(block.header, block.rows)
                is MarkdownBlock.Media -> MediaBlock(block)
                MarkdownBlock.Rule -> Hairline()
            }
        }
    }
}

@Composable
private fun MarkdownList(items: List<String>, start: Int?) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        items.forEachIndexed { index, item ->
            val marker = start?.let { "${it + index}." } ?: "–"
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(marker, style = Theme.monoLabel.copy(fontSize = 15.sp))
                InlineText(item)
            }
        }
    }
}

@Composable
private fun MarkdownTable(header: List<String>, rows: List<List<String>>) {
    Row(Modifier.horizontalScroll(rememberScrollState())) {
        Column(Modifier.padding(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                for (i in header.indices) {
                    InlineText(header[i], color = Theme.textBright, style = androidx.compose.ui.text.TextStyle(fontWeight = FontWeight.SemiBold))
                }
            }
            Hairline()
            for (row in rows) {
                Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                    for (i in header.indices) {
                        InlineText(row.getOrElse(i) { "" })
                    }
                }
                Hairline()
            }
        }
    }
}

private val HTML_LANGUAGES = setOf("html", "htm", "svg")

/** html/htm/svg fences, plus unlabeled/xml fences whose content is a page or an SVG. */
fun isHtmlBlock(language: String, text: String): Boolean {
    val lang = language.trim().lowercase()
    if (lang in HTML_LANGUAGES) return true
    if (lang.isNotEmpty() && lang != "xml") return false
    val head = text.trimStart().lowercase()
    return head.startsWith("<!doctype html") || head.startsWith("<html") || head.startsWith("<svg")
}

@Composable
private fun CodeBlock(block: MarkdownBlock.Code, copy: (String) -> Unit) {
    if (!isHtmlBlock(block.language, block.text)) {
        CodeBlockContainer(block.language, block.text, copy)
        return
    }
    if (!block.closed) {
        // Still streaming: quiet row instead of half-written markup scrolling past.
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Blocks()
            Text("Writing HTML · ${block.text.lines().size} lines", style = Theme.monoLabel)
        }
        return
    }
    var showSource by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxWidth()) {
        WebCard(WebDocument.preview(block.text), initialHeight = 300.0)
        Row(Modifier.fillMaxWidth().padding(top = 8.dp), horizontalArrangement = Arrangement.End) {
            InterfrangeAction(onClick = { showSource = !showSource }) {
                Text(if (showSource) "Hide source" else "Source", style = Theme.monoLabel)
            }
            Box(Modifier.width(14.dp))
            InterfrangeAction(onClick = { copy(block.text) }) {
                Text("Copy", style = Theme.monoLabel)
            }
        }
        if (showSource) {
            Box(Modifier.padding(top = 8.dp)) { CodeBlockContainer(block.language, block.text, copy) }
        }
    }
}

@Composable
fun CodeBlockContainer(language: String, text: String, copy: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    var copied by remember { mutableStateOf(false) }
    LaunchedEffect(copied) {
        if (copied) { kotlinx.coroutines.delay(1000); copied = false }
    }
    val lines = text.lines()
    val shown = if (expanded || lines.size <= 30) text else lines.take(30).joinToString("\n")
    val styled = remember(shown, language) { highlighted(shown, language) }

    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(Theme.bg)
            .border(1.dp, Theme.border, RoundedCornerShape(10.dp)),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(start = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(language.lowercase().ifEmpty { "code" }, style = Theme.monoLabel.copy(color = Theme.textFaint))
            Box(Modifier.weight(1f))
            InterfrangeIconAction(
                icon = if (copied) R.drawable.ic_check else R.drawable.ic_copy,
                label = if (copied) "Copied" else "Copy",
                onClick = { copy(text); copied = true },
                tint = Theme.textDim,
            )
        }
        Hairline()
        Row(Modifier.horizontalScroll(rememberScrollState()).padding(12.dp)) {
            SelectionContainer {
                Text(
                    styled,
                    style = Theme.monoLabel.copy(fontSize = 13.sp, lineHeight = 19.sp, color = Theme.text),
                )
            }
        }
        if (!expanded && lines.size > 30) {
            InterfrangeAction(onClick = { expanded = true }, modifier = Modifier.fillMaxWidth()) {
                Text("Show all ${lines.size} lines", style = Theme.monoLabel.copy(color = Theme.accent))
            }
        } else if (expanded && lines.size > 30) {
            InterfrangeAction(onClick = { expanded = false }, modifier = Modifier.fillMaxWidth()) {
                Text("Show less", style = Theme.monoLabel.copy(color = Theme.accent))
            }
        }
    }
}

/** Builds the highlighted text once per (text, language). */
fun highlighted(text: String, language: String): AnnotatedString = buildAnnotatedString {
    append(text)
    for (span in app.frange.kit.Highlight.spans(text, language)) {
        val style = when (span.kind) {
            app.frange.kit.Highlight.Kind.Keyword -> SpanStyle(color = Theme.synKeyword)
            app.frange.kit.Highlight.Kind.String -> SpanStyle(color = Theme.synString)
            app.frange.kit.Highlight.Kind.Number -> SpanStyle(color = Theme.synNumber)
            app.frange.kit.Highlight.Kind.Comment -> SpanStyle(color = Theme.synComment, fontStyle = FontStyle.Italic)
            app.frange.kit.Highlight.Kind.Type -> SpanStyle(color = Theme.synType)
            app.frange.kit.Highlight.Kind.Attribute -> SpanStyle(color = Theme.synAttribute)
            app.frange.kit.Highlight.Kind.Function -> SpanStyle(color = Theme.synFunction)
            app.frange.kit.Highlight.Kind.Punctuation -> SpanStyle(color = Theme.synPunctuation)
        }
        addStyle(style, span.start, span.end)
    }
}

@Composable
fun InlineText(
    text: String,
    color: androidx.compose.ui.graphics.Color = Theme.text,
    style: androidx.compose.ui.text.TextStyle = androidx.compose.ui.text.TextStyle.Default,
    onMedia: ((app.frange.kit.MediaRef) -> Unit)? = null,
) {
    val context = androidx.compose.ui.platform.LocalContext.current
    val scope = androidx.compose.runtime.rememberCoroutineScope()
    val mediaClick: (app.frange.kit.MediaRef) -> Unit = onMedia ?: { ref ->
        scope.launch {
            MediaFetcher.file(ref.id, ref.name, java.io.File(context.cacheDir, "media/open"))?.let {
                val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", it)
                val intent = android.content.Intent(android.content.Intent.ACTION_VIEW)
                    .setDataAndType(uri, ref.mime)
                    .addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION)
                try { context.startActivity(intent) } catch (_: Exception) { }
            }
        }
    }
    val rendered = remember(text) { inlineMarkdown(text) { url -> app.frange.kit.MediaRef.parse(url)?.let(mediaClick) } }
    SelectionContainer {
        Text(
            rendered,
            style = Theme.body.merge(style).copy(color = color),
        )
    }
}

/** Minimal inline markdown: links, bold, italic, strikethrough, inline code.
 * `onMediaLink` receives raw `frange-media:` URLs for clickable handling. */
fun inlineMarkdown(text: String, onMediaLink: ((String) -> Unit)? = null): AnnotatedString = buildAnnotatedString {
    var i = 0
    val n = text.length
    fun startsWith(s: String, at: Int = i) = text.startsWith(s, at)

    while (i < n) {
        when {
            // image embed `![alt](url)` inline: renders as the alt link — the bang is markup, not text
            startsWith("![") -> { i++ }
            startsWith("[") -> {
                val close = text.indexOf("](", i)
                if (close > i) {
                    val end = text.indexOf(')', close + 2)
                    if (end > close) {
                        val label = text.substring(i + 1, close)
                        val url = text.substring(close + 2, end)
                        val scheme = url.substringBefore(':').lowercase()
                        if (scheme == "frange-media" && onMediaLink != null) {
                            withLink(
                                androidx.compose.ui.text.LinkAnnotation.Clickable(
                                    "frange-media",
                                    styles = TextLinkStyles(
                                        SpanStyle(color = Theme.accent, textDecoration = TextDecoration.Underline)
                                    ),
                                ) { onMediaLink(url) }
                            ) { append(label) }
                        } else if (scheme in listOf("https", "http", "mailto")) {
                            withLink(
                                LinkAnnotation.Url(
                                    url,
                                    styles = TextLinkStyles(
                                        SpanStyle(color = Theme.accent, textDecoration = TextDecoration.Underline)
                                    ),
                                )
                            ) { append(label) }
                        } else {
                            append(label)
                        }
                        i = end + 1
                        continue
                    }
                }
                append(text[i]); i++
            }
            startsWith("**") || startsWith("__") -> {
                val mark = text.substring(i, i + 2)
                val end = text.indexOf(mark, i + 2)
                if (end > i + 2) {
                    withStyle(SpanStyle(fontWeight = FontWeight.SemiBold)) { append(text.substring(i + 2, end)) }
                    i = end + 2
                } else { append(text[i]); i++ }
            }
            text[i] == '*' || text[i] == '_' -> {
                val mark = text[i]
                val end = text.indexOf(mark, i + 1)
                if (end > i + 1) {
                    withStyle(SpanStyle(fontStyle = FontStyle.Italic)) { append(text.substring(i + 1, end)) }
                    i = end + 1
                } else { append(text[i]); i++ }
            }
            startsWith("~~") -> {
                val end = text.indexOf("~~", i + 2)
                if (end > i + 2) {
                    withStyle(SpanStyle(textDecoration = TextDecoration.LineThrough)) { append(text.substring(i + 2, end)) }
                    i = end + 2
                } else { append(text[i]); i++ }
            }
            text[i] == '`' -> {
                val end = text.indexOf('`', i + 1)
                if (end > i + 1) {
                    withStyle(SpanStyle(fontFamily = Theme.mono, background = Theme.raised)) {
                        append(text.substring(i + 1, end))
                    }
                    i = end + 1
                } else { append(text[i]); i++ }
            }
            else -> { append(text[i]); i++ }
        }
    }
}
