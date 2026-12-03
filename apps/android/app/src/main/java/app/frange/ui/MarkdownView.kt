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
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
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
import app.frange.kit.Markdown
import app.frange.kit.MarkdownBlock

@Composable
fun MarkdownView(text: String, copy: (String) -> Unit, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        for (block in Markdown.parse(text)) {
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
                is MarkdownBlock.Code -> CodeBlock(block.language, block.text, copy)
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

@Composable
private fun CodeBlock(language: String, text: String, copy: (String) -> Unit) {
    var showPreview by remember { mutableStateOf(false) }
    Column(
        Modifier
            .fillMaxWidth()
            .background(Theme.bg)
            .drawBehind {
                val stroke = 1.dp.toPx()
                drawRect(Theme.border, size = size.copy(width = size.width, height = size.height), style = androidx.compose.ui.graphics.drawscope.Stroke(stroke))
            }
            .padding(10.dp),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(language.ifEmpty { "text" }, style = Theme.monoLabel)
            Box(Modifier.weight(1f))
            if (language.lowercase() in listOf("html", "htm", "svg")) {
                FrangeAction(onClick = { showPreview = !showPreview }) {
                    Text(if (showPreview) "Hide preview" else "Preview", style = Theme.monoLabel)
                }
            }
            FrangeAction(onClick = { copy(text) }) {
                Text("Copy", style = Theme.monoLabel)
            }
        }
        Row(Modifier.horizontalScroll(rememberScrollState())) {
            SelectionContainer {
                Text(text, style = Theme.monoLabel.copy(fontSize = 13.sp, color = Theme.text))
            }
        }
        if (showPreview) WebCard(WebDocument.preview(text), initialHeight = 300.0)
    }
}

@Composable
fun InlineText(
    text: String,
    color: androidx.compose.ui.graphics.Color = Theme.text,
    style: androidx.compose.ui.text.TextStyle = androidx.compose.ui.text.TextStyle.Default,
) {
    SelectionContainer {
        Text(inlineMarkdown(text), style = Theme.body.merge(style).copy(color = color))
    }
}

/** Minimal inline markdown: links, bold, italic, strikethrough, inline code. */
fun inlineMarkdown(text: String): AnnotatedString = buildAnnotatedString {
    var i = 0
    val n = text.length
    fun startsWith(s: String, at: Int = i) = text.startsWith(s, at)

    while (i < n) {
        when {
            startsWith("[") -> {
                val close = text.indexOf("](", i)
                if (close > i) {
                    val end = text.indexOf(')', close + 2)
                    if (end > close) {
                        val label = text.substring(i + 1, close)
                        val url = text.substring(close + 2, end)
                        val scheme = url.substringBefore(':').lowercase()
                        if (scheme in listOf("https", "http", "mailto")) {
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
