package app.frange.kit

import app.frange.kit.Highlight.Kind
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class HighlightTest {
    private fun kinds(text: String, lang: String) =
        Highlight.spans(text, lang).map { it.kind to text.substring(it.start, it.end) }

    private fun has(text: String, lang: String, kind: Kind, needle: String) =
        kinds(text, lang).any { it.first == kind && it.second == needle }

    @Test
    fun kotlinKeywordsStringsComments() {
        val code = "fun main() { // hi\n  val s = \"x\" // done\n}"
        assertTrue(has(code, "kotlin", Kind.Keyword, "fun"))
        assertTrue(has(code, "kotlin", Kind.Keyword, "val"))
        assertTrue(has(code, "kotlin", Kind.String, "\"x\""))
        assertTrue(has(code, "kotlin", Kind.Comment, "// hi"))
        assertTrue(has(code, "kotlin", Kind.Function, "main"))
    }

    @Test
    fun pythonDefTypesNumbers() {
        val code = "def total(xs):\n    return sum(xs) + 3.5  # tail\nclass A: pass\n"
        assertTrue(has(code, "python", Kind.Keyword, "def"))
        assertTrue(has(code, "python", Kind.Keyword, "return"))
        assertTrue(has(code, "python", Kind.Number, "3.5"))
        assertTrue(has(code, "python", Kind.Comment, "# tail"))
        assertTrue(has(code, "python", Kind.Type, "A"))
    }

    @Test
    fun jsonKeysValuesLiterals() {
        val code = """{"a": 1, "b": "x", "ok": true}"""
        assertTrue(has(code, "json", Kind.Attribute, "\"a\""))
        assertTrue(has(code, "json", Kind.String, "\"x\""))
        assertTrue(has(code, "json", Kind.Number, "1"))
        assertTrue(has(code, "json", Kind.Number, "true"))
    }

    @Test
    fun htmlTagsAttributesAndInlineScript() {
        val code = """<div class="x">hi</div><script>const n = 1 // go</script><style>body { color: red }</style>"""
        val spans = kinds(code, "html")
        assertTrue(spans.any { it.first == Kind.Type && it.second == "<div" })
        assertTrue(spans.any { it.first == Kind.Attribute && it.second == "class" })
        assertTrue(spans.any { it.first == Kind.String && it.second == "\"x\"" })
        assertTrue(spans.any { it.first == Kind.Keyword && it.second == "const" })
        assertTrue(spans.any { it.first == Kind.Comment && it.second == "// go" })
        assertTrue(spans.any { it.first == Kind.Attribute && it.second == "color" })
    }

    @Test
    fun htmlCommentIsComment() {
        assertTrue(has("<p><!-- note --></p>", "html", Kind.Comment, "<!-- note -->"))
    }

    @Test
    fun unterminatedStringDoesNotHang() {
        val spans = Highlight.spans("val s = \"abc\nval t = 2", "kotlin")
        // string ends at the newline, rest still tokenizes
        assertTrue(spans.any { it.kind == Kind.Keyword })
        assertTrue(spans.none { it.end > "val s = \"abc\nval t = 2".length })
    }

    @Test
    fun nestedBlockComments() {
        val code = "/* a /* b */ c */ val x = 1"
        val spans = Highlight.spans(code, "rust")
        assertTrue(spans.any { it.kind == Kind.Comment && it.start == 0 && it.end == code.indexOf("val") - 1 })
        assertTrue(has(code, "rust", Kind.Keyword, "val"))
    }

    @Test
    fun unknownLanguageIsPlain() {
        assertEquals(emptyList<Highlight.Span>(), Highlight.spans("anything", "brainfuck"))
        assertEquals(emptyList<Highlight.Span>(), Highlight.spans("anything", ""))
    }

    @Test
    fun markdownHeadingsAndCode() {
        val md = "# Title\nsome `inline` and **bold**\n```kotlin\nval x = 1\n```"
        assertTrue(has(md, "markdown", Kind.Type, "# Title"))
        assertTrue(has(md, "markdown", Kind.String, "`inline`"))
        assertTrue(has(md, "markdown", Kind.Attribute, "**bold**"))
    }
}
