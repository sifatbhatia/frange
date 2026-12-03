package app.frange.ui

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import app.frange.kit.ActivityContent
import app.frange.kit.BridgeJson
import kotlinx.serialization.json.JsonPrimitive

@Composable
fun ActivityCardView(content: ActivityContent, sendPrompt: (String) -> Unit) {
    when {
        content.status == "error" -> Text(
            content.error ?: "The interactive answer could not be rendered.",
            color = Theme.error,
            fontSize = androidx.compose.ui.unit.TextUnit(13f, androidx.compose.ui.unit.TextUnitType.Sp),
        )
        content.html != null || content.css != null ->
            WebCard(WebDocument.activity(content), content.initialHeight ?: 240.0, sendPrompt)
        else -> Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Blocks()
            Text(
                content.placeholderMessages?.firstOrNull() ?: "Building card…",
                style = Theme.monoLabel,
            )
        }
    }
}

/** Shared chrome for rendered web content: full width, rounded clip, hairline. */
@Composable
fun CardFrame(content: @Composable () -> Unit) {
    Box(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(Theme.bg)
            .border(1.dp, Theme.border, RoundedCornerShape(12.dp)),
    ) { content() }
}

data class WebDocument(val source: String, val interactive: Boolean) {
    companion object {
        fun activity(content: ActivityContent): WebDocument {
            val functions = content.jsFunctions.orEmpty().toSortedMap().map { (key, value) ->
                "window[${jsString(key)}] = $value;"
            }
            val expressions = content.jsExpressions.orEmpty().toSortedMap().map { (key, value) ->
                "try { window[${jsString(key)}] = ($value); } catch {}"
            }
            return make(content.html ?: "", content.css ?: "", (functions + expressions).joinToString("\n"), interactive = true)
        }

        fun preview(html: String) = make(html, "", "", interactive = true)

        private fun jsString(text: String): String =
            JsonPrimitive(text).toString().replace("<", "\\u003c")

        private fun make(html: String, css: String, script: String, interactive: Boolean): WebDocument {
            return WebDocument(
                """
                <!doctype html><html><head><meta charset="utf-8">
                <meta name="viewport" content="width=device-width,initial-scale=1">
                <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' https: blob:; style-src 'unsafe-inline' https:; img-src data: blob: https:; font-src data: https:; connect-src https:; media-src data: blob: https:; frame-src 'none'; form-action 'none'; base-uri 'none'">
                <script type="importmap">{"imports":{"three":"https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js","echarts":"https://cdn.jsdelivr.net/npm/echarts@5.5.1/dist/echarts.esm.min.js","chart.js":"https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"}}</script>
                <style>html,body{margin:0;padding:0;background:#1A1918;color:#D6D3C8;font-family:system-ui,sans-serif}*{box-sizing:border-box}$css</style>
                </head><body>$html<script>$script</script></body></html>
                """.trimIndent(),
                interactive,
            )
        }
    }
}

@Composable
fun WebCard(document: WebDocument, initialHeight: Double, sendPrompt: ((String) -> Unit)? = null) {
    var measuredHeight by remember { mutableStateOf<Double?>(null) }
    val height = measuredHeight?.coerceIn(120.0, 1400.0) ?: initialHeight.coerceIn(120.0, 1400.0)
    CardFrame {
        AndroidView(
            factory = { context -> EmbeddedWebView.create(context, document) },
            update = { view -> view.update(document, sendPrompt) { h -> measuredHeight = h } },
            modifier = Modifier.height(height.dp),
        )
    }
}

/** Port of EmbeddedWebView.swift: script handlers, navigation lockdown, resize reporting. */
@SuppressLint("SetJavaScriptEnabled")
class EmbeddedWebView @JvmOverloads constructor(
    context: android.content.Context,
    private var document: WebDocument = WebDocument("", false),
    attrs: android.util.AttributeSet? = null,
) : WebView(context, attrs) {

    private var sendPrompt: ((String) -> Unit)? = null
    private var resize: ((Double) -> Unit)? = null
    private var loadedDocument: WebDocument? = null

    private inner class Bridge {
        @JavascriptInterface
        fun post(name: String, json: String) {
            val value = runCatching { BridgeJson.parseToJsonElement(json) }.getOrNull()?.let {
                (it as? kotlinx.serialization.json.JsonObject)
            } ?: return
            if (value.size != 1) return
            when (name) {
                "sendPrompt" -> {
                    val text = (value["text"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return
                    if (text.length > 2000 || text.isBlank()) return
                    post { sendPrompt?.invoke(text) }
                }
                "openLink" -> {
                    val raw = (value["url"] as? JsonPrimitive)?.takeIf { it.isString }?.content ?: return
                    val uri = runCatching { Uri.parse(raw) }.getOrNull() ?: return
                    if (uri.scheme?.lowercase() != "https" || uri.host.isNullOrEmpty() ||
                        uri.userInfo != null
                    ) return
                    post { openExternal(uri) }
                }
                "resize" -> {
                    val height = (value["height"] as? JsonPrimitive)?.content?.toDoubleOrNull() ?: return
                    if (!height.isFinite()) return
                    post { resize?.invoke(height.coerceIn(80.0, 1600.0)) }
                }
            }
        }
    }

    private fun openExternal(uri: Uri) {
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, uri)) }
    }

    init {
        settings.apply {
            javaScriptEnabled = true
            javaScriptCanOpenWindowsAutomatically = false
            allowFileAccess = false
            allowContentAccess = false
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            domStorageEnabled = true
            setGeolocationEnabled(false)
            mediaPlaybackRequiresUserGesture = true
        }
        isVerticalScrollBarEnabled = false
        addJavascriptInterface(Bridge(), "FrangeBridge")
        webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val uri = request.url
                if (uri.scheme == "https" && request.isForMainFrame) {
                    openExternal(uri)
                }
                return true
            }

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) =
                if (request.isForMainFrame && request.url.scheme != "data" && request.url.toString() != "about:blank") {
                    android.webkit.WebResourceResponse("text/plain", "utf-8", null)
                } else {
                    super.shouldInterceptRequest(view, request)
                }

            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                view.evaluateJavascript(PAGE_HELPERS + MESSAGE_HELPERS, null)
            }
        }
    }

    fun update(document: WebDocument, sendPrompt: ((String) -> Unit)?, resize: (Double) -> Unit) {
        this.sendPrompt = sendPrompt
        this.resize = resize
        if (loadedDocument != document) {
            loadedDocument = document
            loadDataWithBaseURL(null, document.source, "text/html", "utf-8", null)
        }
    }

    companion object {
        fun create(context: android.content.Context, document: WebDocument) = EmbeddedWebView(context, document)

        private const val PAGE_HELPERS = """
        window.sendPrompt = value => {
            const text = typeof value === 'string' ? value : value?.text
            if (typeof text === 'string')
                document.dispatchEvent(new CustomEvent('frange-send-prompt', {detail: text}))
        }
        window.openLink = value => {
            const url = typeof value === 'string' ? value : value?.url
            if (typeof url === 'string')
                document.dispatchEvent(new CustomEvent('frange-open-link', {detail: url}))
        }
        """

        private const val MESSAGE_HELPERS = """
        document.addEventListener('frange-send-prompt', event => {
            if (navigator.userActivation?.isActive && typeof event.detail === 'string')
                window.FrangeBridge.post('sendPrompt', JSON.stringify({text: event.detail}))
        })
        document.addEventListener('frange-open-link', event => {
            if (navigator.userActivation?.isActive && typeof event.detail === 'string')
                window.FrangeBridge.post('openLink', JSON.stringify({url: event.detail}))
        })
        document.addEventListener('DOMContentLoaded', () => {
            const resize = () => window.FrangeBridge.post('resize', JSON.stringify({height: Math.max(document.body.scrollHeight, document.body.offsetHeight)}))
            new ResizeObserver(resize).observe(document.body)
            resize()
        })
        """
    }
}
