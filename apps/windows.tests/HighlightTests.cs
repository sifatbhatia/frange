using Hermes.Services;
using Xunit;

namespace Frange.Tests;

/// Port of the Android HighlightTest suite — same cases, same expected kinds and covered text.
public class HighlightTests
{
    private static List<(Highlight.Kind Kind, string Text)> Kinds(string text, string lang) =>
        Highlight.Spans(text, lang).Select(s => (s.Kind, text.Substring(s.Start, s.End - s.Start))).ToList();

    private static bool Has(string text, string lang, Highlight.Kind kind, string needle) =>
        Kinds(text, lang).Any(k => k.Kind == kind && k.Text == needle);

    [Fact]
    public void KotlinKeywordsStringsComments()
    {
        var code = "fun main() { // hi\n  val s = \"x\" // done\n}";
        Assert.True(Has(code, "kotlin", Highlight.Kind.Keyword, "fun"));
        Assert.True(Has(code, "kotlin", Highlight.Kind.Keyword, "val"));
        Assert.True(Has(code, "kotlin", Highlight.Kind.String, "\"x\""));
        Assert.True(Has(code, "kotlin", Highlight.Kind.Comment, "// hi"));
        Assert.True(Has(code, "kotlin", Highlight.Kind.Function, "main"));
    }

    [Fact]
    public void PythonDefTypesNumbers()
    {
        var code = "def total(xs):\n    return sum(xs) + 3.5  # tail\nclass A: pass\n";
        Assert.True(Has(code, "python", Highlight.Kind.Keyword, "def"));
        Assert.True(Has(code, "python", Highlight.Kind.Keyword, "return"));
        Assert.True(Has(code, "python", Highlight.Kind.Number, "3.5"));
        Assert.True(Has(code, "python", Highlight.Kind.Comment, "# tail"));
        Assert.True(Has(code, "python", Highlight.Kind.Type, "A"));
    }

    [Fact]
    public void JsonKeysValuesLiterals()
    {
        var code = "{\"a\": 1, \"b\": \"x\", \"ok\": true}";
        Assert.True(Has(code, "json", Highlight.Kind.Attribute, "\"a\""));
        Assert.True(Has(code, "json", Highlight.Kind.String, "\"x\""));
        Assert.True(Has(code, "json", Highlight.Kind.Number, "1"));
        Assert.True(Has(code, "json", Highlight.Kind.Number, "true"));
    }

    [Fact]
    public void HtmlTagsAttributesAndInlineScript()
    {
        var code = "<div class=\"x\">hi</div><script>const n = 1 // go</script><style>body { color: red }</style>";
        var spans = Kinds(code, "html");
        Assert.Contains(spans, s => s.Kind == Highlight.Kind.Type && s.Text == "<div");
        Assert.Contains(spans, s => s.Kind == Highlight.Kind.Attribute && s.Text == "class");
        Assert.Contains(spans, s => s.Kind == Highlight.Kind.String && s.Text == "\"x\"");
        Assert.Contains(spans, s => s.Kind == Highlight.Kind.Keyword && s.Text == "const");
        Assert.Contains(spans, s => s.Kind == Highlight.Kind.Comment && s.Text == "// go");
        Assert.Contains(spans, s => s.Kind == Highlight.Kind.Attribute && s.Text == "color");
    }

    [Fact]
    public void HtmlClosingTagDoesNotSwallowBody()
    {
        // </script> must not start a JS sub-scan over the rest of the document.
        var code = "<script>a()</script><p>hello</p>";
        Assert.False(Has(code, "html", Highlight.Kind.Comment, "hello</p>"));
        Assert.True(Has(code, "html", Highlight.Kind.Type, "<p"));
    }

    [Fact]
    public void HtmlCommentIsComment()
    {
        Assert.True(Has("<p><!-- note --></p>", "html", Highlight.Kind.Comment, "<!-- note -->"));
    }

    [Fact]
    public void UnterminatedStringDoesNotHang()
    {
        var code = "val s = \"abc\nval t = 2";
        var spans = Highlight.Spans(code, "kotlin");
        Assert.Contains(spans, s => s.Kind == Highlight.Kind.Keyword);
        Assert.DoesNotContain(spans, s => s.End > code.Length);
    }

    [Fact]
    public void NestedBlockComments()
    {
        var code = "/* a /* b */ c */ val x = 1";
        var spans = Highlight.Spans(code, "rust");
        Assert.Contains(spans, s => s.Kind == Highlight.Kind.Comment && s.Start == 0 && s.End == code.IndexOf("val", StringComparison.Ordinal) - 1);
        Assert.True(Has(code, "rust", Highlight.Kind.Keyword, "val"));
    }

    [Fact]
    public void UnknownLanguageIsPlain()
    {
        Assert.Empty(Highlight.Spans("anything", "brainfuck"));
        Assert.Empty(Highlight.Spans("anything", ""));
    }

    [Fact]
    public void PythonTripleQuotedDocstring()
    {
        var code = "def f():\n    \"\"\"Lines and Blank\nInline comments\nValues as strings\"\"\"\n    return 1";
        Assert.False(Has(code, "python", Highlight.Kind.Keyword, "and"));
        Assert.False(Has(code, "python", Highlight.Kind.Type, "Lines"));
        Assert.False(Has(code, "python", Highlight.Kind.Type, "Values"));
        Assert.True(Has(code, "python", Highlight.Kind.String, "\"\"\"Lines and Blank\nInline comments\nValues as strings\"\"\""));
        Assert.True(Has(code, "python", Highlight.Kind.Keyword, "return"));
    }

    [Fact]
    public void PythonPrefixedAndSingleTripleAndUnterminated()
    {
        Assert.True(Has("s = rb\"\"\"x\\ny\"\"\"", "python", Highlight.Kind.String, "\"\"\"x\\ny\"\"\""));
        Assert.True(Has("s = '''a\nb'''", "python", Highlight.Kind.String, "'''a\nb'''"));
        Assert.True(Has("s = \"\"\"unterminated\nstill string", "python", Highlight.Kind.String, "\"\"\"unterminated\nstill string"));
    }

    [Fact]
    public void KotlinTripleQuotedRawString()
    {
        var code = "val s = \"\"\"line one\nline two val\n\"\"\"";
        Assert.True(Has(code, "kotlin", Highlight.Kind.String, "\"\"\"line one\nline two val\n\"\"\""));
        Assert.False(Has(code, "kotlin", Highlight.Kind.Keyword, "val\nline"));
        Assert.Equal(1, Highlight.Spans(code, "kotlin").Count(s => s.Kind == Highlight.Kind.Keyword));
    }

    [Fact]
    public void JsTemplateLiteralSpansWhole()
    {
        var code = "const s = `hello ${name}\nbye`";
        Assert.True(Has(code, "js", Highlight.Kind.String, "`hello ${name}\nbye`"));
        Assert.True(Has(code, "js", Highlight.Kind.Keyword, "const"));
    }

    [Fact]
    public void GoBacktickRawString()
    {
        Assert.True(Has("var s = `a\nb`", "go", Highlight.Kind.String, "`a\nb`"));
    }

    [Fact]
    public void RustRawStrings()
    {
        Assert.True(Has("let s = r\"a b\"", "rust", Highlight.Kind.String, "r\"a b\""));
        Assert.True(Has("let s = r#\"a \"b\" c\"#", "rust", Highlight.Kind.String, "r#\"a \"b\" c\"#"));
        Assert.True(Has("let s = br##\"x \"y\"\"##", "rust", Highlight.Kind.String, "br##\"x \"y\"\"##"));
        Assert.True(Has("let s = r#\"unterminated", "rust", Highlight.Kind.String, "r#\"unterminated"));
    }

    [Fact]
    public void CsharpVerbatimString()
    {
        Assert.True(Has("var s = @\"a\"\"b\"", "cs", Highlight.Kind.String, "\"a\"\"b\""));
    }

    [Fact]
    public void TomlMultiLineStrings()
    {
        var code = "k = \"\"\"a\nb\"\"\"\nt = '''c\nd'''";
        Assert.True(Has(code, "toml", Highlight.Kind.String, "\"\"\"a\nb\"\"\""));
        Assert.True(Has(code, "toml", Highlight.Kind.String, "'''c\nd'''"));
        Assert.False(Has(code, "toml", Highlight.Kind.String, "\"\"\"a"));
    }

    [Fact]
    public void MarkdownHeadingsAndCode()
    {
        var md = "# Title\nsome `inline` and **bold**\n```kotlin\nval x = 1\n```";
        Assert.True(Has(md, "markdown", Highlight.Kind.Type, "# Title"));
        Assert.True(Has(md, "markdown", Highlight.Kind.String, "`inline`"));
        Assert.True(Has(md, "markdown", Highlight.Kind.Attribute, "**bold**"));
    }
}
