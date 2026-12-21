package app.frange

import android.app.Activity
import android.graphics.Color
import android.net.Uri
import android.os.Bundle
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowInsetsCompat
import app.frange.bridge.BridgeClient

internal fun WebView.openAgentTerminal(client: BridgeClient, threadId: String) {
    setBackgroundColor(Color.rgb(18, 17, 16))
    settings.allowFileAccess = false
    settings.allowContentAccess = false
    settings.javaScriptEnabled = true
    webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true

        override fun onPageFinished(view: WebView, url: String) {
            if (url == client.terminalPage && view.url == url) client.connectTerminal(view, threadId)
        }
    }
    loadUrl(client.terminalPage)
}

/** Freebuff speaks the bridge's terminal protocol, not AG-UI. */
class LynxTerminalActivity : Activity() {
    private var terminal: WebView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val id = intent.getStringExtra("threadId") ?: return finish()
        val base = FrangeHostModule.stored(this, "interfrange.bridge.url") ?: return finish()
        val token = FrangeHostModule.stored(this, "interfrange.bridge.token") ?: return finish()
        val origin = Uri.parse(base)
        if (origin.scheme !in listOf("http", "https") || origin.host.isNullOrEmpty()) return finish()
        val column = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(Color.rgb(18, 17, 16))
        }
        ViewCompat.setOnApplyWindowInsetsListener(column) { view, insets ->
            val edges = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            view.setPadding(edges.left, edges.top, edges.right, edges.bottom)
            insets
        }
        column.addView(TextView(this).apply {
            text = "  ‹  Freebuff"
            setTextColor(Color.rgb(239, 235, 223))
            textSize = 17f
            gravity = android.view.Gravity.CENTER_VERTICAL
            contentDescription = "Back to agents"
            setOnClickListener { finish() }
        }, -1, (48 * resources.displayMetrics.density).toInt())
        val web = WebView(this)
        terminal = web
        column.addView(web, LinearLayout.LayoutParams(-1, 0, 1f))
        setContentView(column)
        web.openAgentTerminal(BridgeClient(base, token), id)
    }

    override fun onDestroy() {
        terminal?.let {
            (it.parent as? LinearLayout)?.removeView(it)
            it.destroy()
        }
        super.onDestroy()
    }
}
