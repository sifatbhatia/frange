package app.frange

import android.app.Activity
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import com.lynx.tasm.LynxView
import com.lynx.tasm.LynxViewBuilder
import com.lynx.xelement.XElementBehaviors

class LynxUiActivity : Activity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val lynxView = try {
            LynxViewBuilder()
                .setTemplateProvider(LynxBundleTemplateProvider(this))
                .addBehaviors(XElementBehaviors().create())
                .build(this)
        } catch (_: Exception) {
            null
        }

        if (lynxView == null) {
            showMessage("Lynx UI could not be initialized.")
            return
        }
        ViewCompat.setOnApplyWindowInsetsListener(lynxView) { view, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars())
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        setContentView(lynxView)
        try {
            assets.open("main.lynx").use { /* Confirm availability before invoking native rendering. */ }
            // Reduce Motion reaches the bundle as init data (the shell has no global-props
            // channel of its own): Android expresses it as an animator scale of zero.
            val reduceMotion = Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f
            lynxView.renderTemplateUrl("main.lynx", mapOf("route" to "chats", "reduceMotion" to reduceMotion))
        } catch (_: java.io.IOException) {
            showMessage("UI bundle not built\n\nBuild apps/lynx first, then rebuild the Android app.")
        }
    }

    private fun showMessage(message: String) {
        val text = TextView(this).apply {
            text = message
            textSize = 16f
            gravity = android.view.Gravity.CENTER
            setPadding(32, 32, 32, 32)
        }
        text.setOnClickListener { finish() }
        setContentView(text)
    }
}
