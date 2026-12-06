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
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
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
import app.frange.kit.WebDocument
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

@Composable
fun WebCard(document: WebDocument, initialHeight: Double, sendPrompt: ((String) -> Unit)? = null) {
    var measuredHeight by remember { mutableStateOf<Double?>(null) }
    var scriptError by remember(document) { mutableStateOf(false) }
    var fullscreen by remember { mutableStateOf(false) }
    // A document preview is a still thumbnail: it stops growing well under a screenful and
    // a tap opens the full viewer. Scrolling inside the chat list never reaches the page
    // itself — the fullscreen viewer is where the document scrolls and answers taps.
    // An interactive card sizes itself to fit and works inline instead.
    val cap = if (document.interactive) 1400.0 else 480.0
    val height = measuredHeight?.coerceIn(120.0, cap) ?: initialHeight.coerceIn(120.0, cap)
    CardFrame {
        Column {
            Box {
                AndroidView(
                    factory = { context -> EmbeddedWebView.create(context, document) },
                    update = { view -> view.update(document, sendPrompt, { h -> measuredHeight = h }) { scriptError = true } },
                    modifier = Modifier.height(height.dp),
                )
                if (!document.interactive) {
                    Box(Modifier.matchParentSize().clickable(
                        interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                        indication = null,
                    ) { fullscreen = true })
                }
            }
            if (scriptError) {
                Text(
                    "This card ran into a script error, so it may be incomplete.",
                    color = Theme.textFaint,
                    fontSize = androidx.compose.ui.unit.TextUnit(12f, androidx.compose.ui.unit.TextUnitType.Sp),
                    modifier = Modifier.padding(start = 16.dp, end = 16.dp, bottom = 10.dp),
                )
            }
        }
    }
    if (fullscreen) {
        androidx.compose.ui.window.Dialog(
            onDismissRequest = { fullscreen = false },
            properties = androidx.compose.ui.window.DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
        ) {
            Column(Modifier.fillMaxSize().background(Theme.bg)) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = 14.dp, vertical = 10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text("Preview", style = Theme.monoLabel, modifier = Modifier.weight(1f))
                    InterfrangeAction(onClick = { fullscreen = false }) { Text("Close", style = Theme.monoLabel) }
                }
                AndroidView(
                    factory = { context -> EmbeddedWebView.create(context, document) },
                    update = { view -> view.update(document, sendPrompt, {}, {}) },
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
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
    private var cardError: (() -> Unit)? = null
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
                "cardError" -> {
                    // The page-supplied message never reaches the UI — the flag alone is shown.
                    post { cardError?.invoke() }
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
        isNestedScrollingEnabled = true
        addJavascriptInterface(Bridge(), "InterfrangeBridge")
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

    fun update(document: WebDocument, sendPrompt: ((String) -> Unit)?, resize: (Double) -> Unit, cardError: () -> Unit = {}) {
        this.sendPrompt = sendPrompt
        this.resize = resize
        this.cardError = cardError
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
        window.reportHeight = () => document.dispatchEvent(new CustomEvent('frange-report-height'))
        window.__frangeCardError = error => {
            const message = String((error && error.message) || error || 'script error').slice(0, 200)
            document.dispatchEvent(new CustomEvent('frange-card-error', {detail: message}))
        }
        window.addEventListener('error', event => {
            const message = String(event.message || '')
            if (!/^ResizeObserver loop/.test(message)) window.__frangeCardError(message)
        })
        window.addEventListener('unhandledrejection', event => window.__frangeCardError(event.reason))
        """

        private const val MESSAGE_HELPERS = """
        document.addEventListener('frange-send-prompt', event => {
            if ((!navigator.userActivation || navigator.userActivation.isActive) && typeof event.detail === 'string')
                window.InterfrangeBridge.post('sendPrompt', JSON.stringify({text: event.detail}))
        })
        document.addEventListener('frange-open-link', event => {
            if ((!navigator.userActivation || navigator.userActivation.isActive) && typeof event.detail === 'string')
                window.InterfrangeBridge.post('openLink', JSON.stringify({url: event.detail}))
        })
        document.addEventListener('frange-report-height', () => {
            if (document.body)
                window.InterfrangeBridge.post('resize', JSON.stringify({height: Math.max(document.body.scrollHeight, document.body.offsetHeight)}))
        })
        document.addEventListener('frange-card-error', event => {
            window.InterfrangeBridge.post('cardError', JSON.stringify({message: String(event.detail || '').slice(0, 200)}))
        })
        document.addEventListener('DOMContentLoaded', () => {
            const resize = () => window.InterfrangeBridge.post('resize', JSON.stringify({height: Math.max(document.body.scrollHeight, document.body.offsetHeight)}))
            new ResizeObserver(resize).observe(document.body)
            resize()
        })
        window.addEventListener('load', () => {
            const resize = () => window.InterfrangeBridge.post('resize', JSON.stringify({height: Math.max(document.body.scrollHeight, document.body.offsetHeight)}))
            setTimeout(resize, 60)
            setTimeout(resize, 400)
        })
        """
    }
}
