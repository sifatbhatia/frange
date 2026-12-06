package app.frange.kit

import kotlinx.serialization.json.JsonPrimitive

/**
 * The one card document every client renders: same CSP, theme variables, import map and
 * entry ordering (functions then expressions, each sorted by key). Pure — unit-tested in kit.
 * Android injects its host helpers natively (see EmbeddedWebView), so the document carries none.
 */
data class WebDocument(val source: String, val interactive: Boolean) {
    companion object {
        const val CONTENT_SECURITY_POLICY =
            "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: blob:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; connect-src https:; media-src data: blob: https:; frame-src 'none'; form-action 'none'; base-uri 'none'"

        const val IMPORT_MAP =
            """{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js","echarts":"https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.esm.min.js","chart.js":"https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"}}"""

        fun entries(content: ActivityContent): String {
            val functions = content.jsFunctions.orEmpty().toSortedMap().map { (key, value) ->
                "window[${jsString(key)}] = $value;"
            }
            val expressions = content.jsExpressions.orEmpty().toSortedMap().map { (key, value) ->
                "try { window[${jsString(key)}] = ($value); } catch (e) { window.__frangeCardError(e) }"
            }
            return (functions + expressions).joinToString("\n")
        }

        fun activity(content: ActivityContent): WebDocument =
            make(content.html ?: "", content.css ?: "", entries(content), interactive = true)

        fun preview(html: String) = make(html, "", "", interactive = false)

        private fun jsString(text: String): String =
            JsonPrimitive(text).toString().replace("<", "\\u003c")

        private fun make(html: String, css: String, script: String, interactive: Boolean): WebDocument {
            return WebDocument(
                """
                <!doctype html><html><head><meta charset="utf-8">
                <meta name="viewport" content="width=device-width,initial-scale=1">
                <meta http-equiv="Content-Security-Policy" content="$CONTENT_SECURITY_POLICY">
                <script type="importmap">$IMPORT_MAP</script>
                <style>:root{color-scheme:dark;--frange-bg:#1A1918;--frange-raised:#232220;--frange-border:#302E2B;--frange-text:#D6D3C8;--frange-bright:#EFEBDF;--frange-dim:#9A978D;--frange-accent:#8DB8E8;--frange-radius:12px}html,body{margin:0;background:var(--frange-bg);color:var(--frange-text);font-family:system-ui,sans-serif}body{padding:0 10px}*{box-sizing:border-box}$css</style>
                </head><body>$html<script>$script</script></body></html>
                """.trimIndent(),
                interactive,
            )
        }
    }
}
