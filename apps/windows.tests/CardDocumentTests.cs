using System.Text.Json.Nodes;
using Hermes.Services;
using Xunit;

namespace Frange.Tests;

public class CardDocumentTests
{
    private static JsonObject Spec(string json) => JsonNode.Parse(json)!.AsObject();

    [Fact]
    public void DocumentCarriesTheExactCsp()
    {
        var doc = CardDocument.Build(Spec("""{"html":"<div>x</div>"}"""));
        Assert.Contains($"<meta http-equiv=\"Content-Security-Policy\" content=\"{CardDocument.ContentSecurityPolicy}\">", doc);
        Assert.Contains("default-src 'none'", CardDocument.ContentSecurityPolicy);
    }

    [Fact]
    public void ThemeVariablesArePresent()
    {
        var doc = CardDocument.Build(Spec("""{"html":"<div>x</div>"}"""));
        Assert.Contains("--frange-accent:#8DB8E8", doc);
    }

    [Fact]
    public void EntriesAreSortedByKeyFunctionsBeforeExpressions()
    {
        var doc = CardDocument.Build(Spec("""
            {"html":"<div>x</div>","jsFunctions":{"zeta":"function z(){}","alpha":"function a(){}"},"jsExpressions":{"zulu":"1+1","boot":"2+2"}}
            """));
        var ia = doc.IndexOf("window[\"alpha\"] = function a(){};", StringComparison.Ordinal);
        var iz = doc.IndexOf("window[\"zeta\"] = function z(){};", StringComparison.Ordinal);
        var ib = doc.IndexOf("window[\"boot\"] = (2+2);", StringComparison.Ordinal);
        var izu = doc.IndexOf("window[\"zulu\"] = (1+1);", StringComparison.Ordinal);
        Assert.True(ia >= 0 && iz > ia, "functions sorted by key");
        Assert.True(ib > iz && izu > ib, "expressions after functions, sorted by key");
    }

    [Fact]
    public void ScriptClosingNameIsEscaped()
    {
        var doc = CardDocument.Build(Spec("""{"html":"<div>x</div>","jsFunctions":{"x</script><script>alert(1)</script>":"function a(){}"}}"""));
        Assert.DoesNotContain("window[\"x</script>", doc);
        // System.Text.Json escapes '<' as an upper-case unicode escape before JsonName's Replace runs.
        Assert.Contains("window[\"x\\u003C/script", doc);
    }

    [Fact]
    public void ExpressionsReportErrorsToTheHost()
    {
        var doc = CardDocument.Build(Spec("""{"html":"<div>x</div>","jsExpressions":{"boot":"boom()"}}"""));
        Assert.Contains("catch (e) { window.__frangeCardError(e) }", doc);
    }

    [Fact]
    public void PreviewDocumentAlsoCarriesTheCsp()
    {
        var doc = CardDocument.Build("<div>preview</div>", "", "");
        Assert.Contains(CardDocument.ContentSecurityPolicy, doc);
    }

    [Fact]
    public void HostScriptDefinesTheHelpers()
    {
        var doc = CardDocument.Build(Spec("""{"html":"<div>x</div>"}"""));
        Assert.Contains("window.sendPrompt = function", doc);
        Assert.Contains("window.openLink = function", doc);
        Assert.Contains("window.reportHeight = function", doc);
    }

    [Fact]
    public void ShellSampleWrittenWhenEnvVarSet()
    {
        // The card-shell browser check reads these samples; only written when asked.
        var dir = Environment.GetEnvironmentVariable("FRANGE_CARD_SHELL_DIR");
        if (string.IsNullOrEmpty(dir)) return;
        Directory.CreateDirectory(dir);
        var sample = Spec("""
            {"html":"<div id=\"out\">static</div><button onclick=\"bump()\">Go</button>","css":"#out{color:var(--frange-accent)}","jsFunctions":{"bump":"function () { document.getElementById('out').textContent = 'clicked' }"},"jsExpressions":{"boot":"(function(){ document.getElementById('out').textContent = 'ran' })()"}}
            """);
        File.WriteAllText(Path.Combine(dir, "sample.html"), CardDocument.Build(sample));
        var throwing = Spec("""
            {"html":"<div id=\"out\">static</div>","jsExpressions":{"boot":"(function(){ throw new Error('boom') })()"}}
            """);
        File.WriteAllText(Path.Combine(dir, "sample-throws.html"), CardDocument.Build(throwing));
    }
}
