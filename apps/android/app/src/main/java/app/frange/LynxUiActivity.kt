package app.frange

import android.app.Activity
import android.content.Intent
import android.os.Bundle
import android.provider.Settings
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.lynx.tasm.LynxView
import com.lynx.tasm.LynxViewBuilder
import com.lynx.xelement.XElementBehaviors

class LynxUiActivity : Activity() {
    private var lynxView: LynxView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val view = try {
            val builder = LynxViewBuilder()
                .setTemplateProvider(LynxBundleTemplateProvider(this))
                .addBehaviors(XElementBehaviors().create())
            builder.registerModule("FrangeHost", FrangeHostModule::class.java)
            builder.build(this)
        } catch (_: Exception) {
            null
        }

        if (view == null) {
            showMessage("Lynx UI could not be initialized.")
            return
        }
        lynxView = view
        ViewCompat.setOnApplyWindowInsetsListener(view) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        // The LynxView is one focusable surface: Android's default focus highlight would wash
        // the whole screen grey whenever a hardware key puts the window in key-navigation mode.
        view.defaultFocusHighlightEnabled = false
        setContentView(view)
        try {
            assets.open("main.lynx").use { /* Confirm availability before invoking native rendering. */ }
            // Reduce Motion reaches the bundle as init data (the shell has no global-props
            // channel of its own): Android expresses it as an animator scale of zero.
            val reduceMotion = Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
            val initData = mutableMapOf<String, Any>("route" to "chats", "reduceMotion" to reduceMotion)
            pairLink(intent)?.let { initData["pairLink"] = it }
            view.renderTemplateUrl("main.lynx", initData)
        } catch (_: java.io.IOException) {
            showMessage("UI bundle not built\n\nBuild apps/lynx first, then rebuild the Android app.")
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        pairLink(intent)?.let { link ->
            lynxView?.updateGlobalProps(mapOf("route" to "chats", "pairLink" to link))
        }
    }

    private fun pairLink(intent: Intent?): String? {
        if (intent?.action != Intent.ACTION_VIEW) return null
        val data = intent.data ?: return null
        val scheme = data.scheme?.lowercase() ?: return null
        if (scheme != "hermescompanion" && scheme != "hc") return null
        return data.toString()
    }

    private fun showMessage(message: String) {
        val text = TextView(this).apply {
            this.text = message
            textSize = 16f
            gravity = android.view.Gravity.CENTER
            setPadding(32, 32, 32, 32)
        }
        text.setOnClickListener { finish() }
        setContentView(text)
    }
}
