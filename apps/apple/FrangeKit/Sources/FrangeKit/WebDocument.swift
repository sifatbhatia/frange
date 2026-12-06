import Foundation

/// The one card document every client renders: same CSP, theme variables, import map and
/// entry ordering (functions then expressions, each sorted by key). Pure — tested in FrangeKit.
/// Apple injects its host helpers natively (EmbeddedWebView user scripts), so the document carries none.
public struct WebDocument: Equatable, Sendable {
    public let source: String
    public let interactive: Bool

    public static let contentSecurityPolicy =
        "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: blob:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; connect-src https:; media-src data: blob: https:; frame-src 'none'; form-action 'none'; base-uri 'none'"

    public static let importMap =
        #"{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js","echarts":"https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.esm.min.js","chart.js":"https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"}}"#

    public static func entries(_ content: ActivityContent) -> String {
        let functions = (content.jsFunctions ?? [:]).sorted { $0.key < $1.key }.map {
            "window[\(jsString($0.key))] = \($0.value);"
        }
        let expressions = (content.jsExpressions ?? [:]).sorted { $0.key < $1.key }.map {
            "try { window[\(jsString($0.key))] = (\($0.value)); } catch (e) { window.__frangeCardError(e) }"
        }
        return (functions + expressions).joined(separator: "\n")
    }

    public static func activity(_ content: ActivityContent) -> WebDocument {
        make(html: content.html ?? "", css: content.css ?? "", script: entries(content), interactive: true)
    }

    public static func preview(_ html: String) -> WebDocument { make(html: html, css: "", script: "", interactive: false) }

    private static func jsString(_ text: String) -> String {
        guard let data = try? JSONEncoder().encode(text) else { return "\"\"" }
        return String(decoding: data, as: UTF8.self).replacingOccurrences(of: "<", with: "\\u003c")
    }

    private static func make(html: String, css: String, script: String, interactive: Bool) -> WebDocument {
        WebDocument(source: """
        <!doctype html><html><head><meta charset="utf-8">
        <meta name="viewport" content="width=device-width,initial-scale=1">
        <meta http-equiv="Content-Security-Policy" content="\(contentSecurityPolicy)">
        <script type="importmap">\(importMap)</script>
        <style>:root{color-scheme:dark;--frange-bg:#1A1918;--frange-raised:#232220;--frange-border:#302E2B;--frange-text:#D6D3C8;--frange-bright:#EFEBDF;--frange-dim:#9A978D;--frange-accent:#8DB8E8;--frange-radius:12px}html,body{margin:0;background:var(--frange-bg);color:var(--frange-text);font-family:system-ui,sans-serif}body{padding:0 10px}*{box-sizing:border-box}\(css)</style>
        </head><body>\(html)<script>\(script)</script></body></html>
        """, interactive: interactive)
    }
}
