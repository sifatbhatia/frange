using System.Text.Json;
using System.Text.Json.Nodes;

namespace Hermes.Services;

/// <summary>
/// The one card document every client renders (same CSP, theme variables, import map and host
/// helpers; only the font stack and the host transport differ). Pure so the tests pin the contract.
/// </summary>
public static class CardDocument
{
    public const string ContentSecurityPolicy =
        "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: blob:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; connect-src https:; media-src data: blob: https:; frame-src 'none'; form-action 'none'; base-uri 'none'";

    public const string ImportMap =
        """{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js","echarts":"https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.esm.min.js","chart.js":"https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"}}""";

    public const string FontStack = """ui-sans-serif,system-ui,"Segoe UI Variable Text","Segoe UI",sans-serif""";

    // Host helpers in their own script element: a syntax error in a card's entries cannot take them down.
    public const string HostScript = """
        (function(){
          function post(m){ if (window.chrome && window.chrome.webview) window.chrome.webview.postMessage(JSON.stringify(m)) }
          function active(){ return !navigator.userActivation || navigator.userActivation.isActive }
          window.sendPrompt = function(v){ var t = typeof v === 'string' ? v : v && v.text; if (typeof t === 'string' && active()) post({type:'sendPrompt', text:t}) }
          window.openLink = function(v){ var u = typeof v === 'string' ? v : v && v.url; if (typeof u === 'string' && /^https:\/\//.test(u) && active()) post({type:'openLink', url:u}) }
          window.reportHeight = function(){ if (document.body) post({type:'resize', height: Math.max(document.body.scrollHeight, document.body.offsetHeight, document.documentElement.scrollHeight)}) }
          window.__frangeCardError = function(e){ post({type:'cardError', message: String((e && e.message) || e || 'script error').slice(0, 200)}) }
          window.addEventListener('error', function(e){ var m = String(e.message || ''); if (!/^ResizeObserver loop/.test(m)) window.__frangeCardError(m) })
          window.addEventListener('unhandledrejection', function(e){ window.__frangeCardError(e.reason) })
          document.addEventListener('DOMContentLoaded', function(){ new ResizeObserver(window.reportHeight).observe(document.body); window.reportHeight() })
          window.addEventListener('load', function(){ setTimeout(window.reportHeight, 60); setTimeout(window.reportHeight, 400) })
        })()
        """;

    private static string JsonName(string name) =>
        JsonValue.Create(name)!.ToJsonString().Replace("<", "\\u003c");

    /// <summary>Functions first, then expressions; each group sorted by key on every client.</summary>
    public static string Entries(JsonObject? spec)
    {
        static IEnumerable<KeyValuePair<string, JsonNode?>> Sorted(JsonNode? node) =>
            node is JsonObject obj ? obj.OrderBy(kv => kv.Key, StringComparer.Ordinal) : [];

        var lines = new List<string>();
        foreach (var kv in Sorted(spec?["jsFunctions"]))
            lines.Add($"window[{JsonName(kv.Key)}] = {kv.Value?.GetValue<string>() ?? "undefined"};");
        foreach (var kv in Sorted(spec?["jsExpressions"]))
            lines.Add($"try {{ window[{JsonName(kv.Key)}] = ({kv.Value?.GetValue<string>() ?? "undefined"}); }} catch (e) {{ window.__frangeCardError(e) }}");
        return string.Join('\n', lines);
    }

    public static string Build(JsonObject spec) => Build(
        spec["html"]?.GetValue<string>() ?? "",
        spec["css"]?.GetValue<string>() ?? "",
        Entries(spec));

    public static string Build(string html, string css, string entries) => $$"""
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="{{ContentSecurityPolicy}}">
        <script type="importmap">{{ImportMap}}</script>
        <style>:root{color-scheme:dark;--frange-bg:#1A1918;--frange-raised:#232220;--frange-border:#302E2B;--frange-text:#D6D3C8;--frange-bright:#EFEBDF;--frange-dim:#9A978D;--frange-accent:#8DB8E8;--frange-radius:12px}html,body{margin:0;background:var(--frange-bg);color:var(--frange-text);font-family:{{FontStack}}}body{padding:0 10px}*{box-sizing:border-box}{{css}}</style>
        <script>{{HostScript}}</script>
        </head><body>{{html}}<script>{{entries}}</script></body></html>
        """;
}
