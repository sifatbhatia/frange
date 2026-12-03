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
    fun pythonTripleQuotedDocstring() {
        val code = "def f():\n    \"\"\"Lines and Blank\nInline comments\nValues as strings\"\"\"\n    return 1"
        // docstring body must not be tokenized as code
        org.junit.Assert.assertFalse(has(code, "python", Kind.Keyword, "and"))
        org.junit.Assert.assertFalse(has(code, "python", Kind.Type, "Lines"))
        org.junit.Assert.assertFalse(has(code, "python", Kind.Type, "Values"))
        assertTrue(has(code, "python", Kind.String, "\"\"\"Lines and Blank\nInline comments\nValues as strings\"\"\""))
        assertTrue(has(code, "python", Kind.Keyword, "return"))
    }

    @Test
    fun pythonPrefixedAndSingleTripleAndUnterminated() {
        assertTrue(has("s = rb\"\"\"x\\ny\"\"\"", "python", Kind.String, "\"\"\"x\\ny\"\"\""))
        assertTrue(has("s = '''a\nb'''", "python", Kind.String, "'''a\nb'''"))
        val code = "s = \"\"\"unterminated\nstill string"
        assertTrue(has(code, "python", Kind.String, "\"\"\"unterminated\nstill string"))
    }

    @Test
    fun kotlinTripleQuotedRawString() {
        val code = "val s = \"\"\"line one\nline two val\n\"\"\""
        assertTrue(has(code, "kotlin", Kind.String, "\"\"\"line one\nline two val\n\"\"\""))
        // "val" inside the raw string is not a keyword
        org.junit.Assert.assertFalse(has(code, "kotlin", Kind.Keyword, "val\nline"))
        assertEquals(1, Highlight.spans(code, "kotlin").count { it.kind == Kind.Keyword })
    }

    @Test
    fun jsTemplateLiteralSpansWhole() {
        val code = "const s = `hello \${name}\nbye`"
        assertTrue(has(code, "js", Kind.String, "`hello \${name}\nbye`"))
        assertTrue(has(code, "js", Kind.Keyword, "const"))
    }

    @Test
    fun goBacktickRawString() {
        val code = "var s = `a\nb`"
        assertTrue(has(code, "go", Kind.String, "`a\nb`"))
    }

    @Test
    fun rustRawStrings() {
        assertTrue(has("let s = r\"a b\"", "rust", Kind.String, "r\"a b\""))
        assertTrue(has("let s = r#\"a \"b\" c\"#", "rust", Kind.String, "r#\"a \"b\" c\"#"))
        assertTrue(has("let s = br##\"x \"y\"\"##", "rust", Kind.String, "br##\"x \"y\"\"##"))
        val code = "let s = r#\"unterminated"
        assertTrue(has(code, "rust", Kind.String, "r#\"unterminated"))
    }

    @Test
    fun csharpVerbatimString() {
        val code = "var s = @\"a\"\"b\""
        assertTrue(has(code, "cs", Kind.String, "\"a\"\"b\""))
    }

    @Test
    fun tomlMultiLineStrings() {
        val code = "k = \"\"\"a\nb\"\"\"\nt = '''c\nd'''"
        assertTrue(has(code, "toml", Kind.String, "\"\"\"a\nb\"\"\""))
        assertTrue(has(code, "toml", Kind.String, "'''c\nd'''"))
        org.junit.Assert.assertFalse(has(code, "toml", Kind.String, "\"\"\"a"))
    }

    @Test
    fun markdownHeadingsAndCode() {
        val md = "# Title\nsome `inline` and **bold**\n```kotlin\nval x = 1\n```"
        assertTrue(has(md, "markdown", Kind.Type, "# Title"))
        assertTrue(has(md, "markdown", Kind.String, "`inline`"))
        assertTrue(has(md, "markdown", Kind.Attribute, "**bold**"))
    }
}
