package app.frange

import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import android.content.Intent
import android.content.SharedPreferences
import android.os.Bundle
import android.provider.Settings
import android.widget.TextView
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import app.frange.ui.Theme
import androidx.core.view.WindowInsetsCompat
import com.lynx.tasm.LynxView
import com.lynx.tasm.LynxViewBuilder
import com.lynx.xelement.XElementBehaviors
import java.lang.ref.WeakReference

class LynxUiActivity : ComponentActivity() {
    companion object {
        internal var workspaceReturn: String? = null
        internal var pendingThread: String? = null
        internal var foreground = WeakReference<LynxUiActivity>(null)

        internal fun queueOpenThread(threadId: String, selection: String?, title: String?) {
            pendingThread = org.json.JSONObject()
                .put("nonce", System.nanoTime().toString())
                .put("threadId", threadId)
                .put("selection", selection ?: "")
                .put("title", title ?: "")
                .toString()
        }
    }
    internal val attachments = LynxAttachments(this)
    internal val pickerBack = object : OnBackPressedCallback(false) {
        override fun handleOnBackPressed() {
            lynxView?.updateGlobalProps(mapOf("modelBack" to System.nanoTime().toString()))
        }
    }

    private var lynxView: LynxView? = null
    private val preferences by lazy { getSharedPreferences("app.frange.settings", MODE_PRIVATE) }
    private val appearanceChanged = SharedPreferences.OnSharedPreferenceChangeListener { _, key ->
        if (key == "frange.appearance") applyAppearance()
    }

    private fun applyAppearance() {
        val day = preferences.getString("frange.appearance", "dark") == "light"
        Theme.light = day
        (lynxView?.parent as? android.view.View)?.setBackgroundColor(if (day) 0xFFFAF8F2.toInt() else 0xFF121110.toInt())
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = day
            isAppearanceLightNavigationBars = day
        }
    }

    override fun onDestroy() {
        preferences.unregisterOnSharedPreferenceChangeListener(appearanceChanged)
        lynxView?.destroy()
        lynxView = null
        super.onDestroy()
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        onBackPressedDispatcher.addCallback(this, pickerBack)
        FrangeHostModule.sharePairing(this)
        FrangeHostModule.configureMedia(this)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        val view = try {
            val builder = LynxViewBuilder()
                .setTemplateProvider(LynxBundleTemplateProvider(this))
                .addBehaviors(XElementBehaviors().create())
                .addBehavior(RichBehavior)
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
        // The LynxView is one focusable surface: Android's default focus highlight would wash
        // the whole screen grey whenever a hardware key puts the window in key-navigation mode.
        view.defaultFocusHighlightEnabled = false
        // A LynxView ignores its own padding (the page drew under the status and gesture bars),
        // so the system-bar insets go on a frame around it.
        val canvas = if (preferences.getString("frange.appearance", "dark") == "light") 0xFFFAF8F2.toInt() else 0xFF121110.toInt()
        val frame = android.widget.FrameLayout(this).apply {
            setBackgroundColor(canvas)
            addView(view, android.widget.FrameLayout.LayoutParams(-1, -1))
        }
        ViewCompat.setOnApplyWindowInsetsListener(frame) { v, insets ->
            val bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.ime())
            if (v.paddingLeft != bars.left || v.paddingTop != bars.top || v.paddingRight != bars.right || v.paddingBottom != bars.bottom) {
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            }
            insets
        }
        setContentView(frame)
        preferences.registerOnSharedPreferenceChangeListener(appearanceChanged)
        applyAppearance()
        try {
            assets.open("main.lynx").use { /* Confirm availability before invoking native rendering. */ }
            // Seed the first frame, then refresh on return from Settings.
            val initData = mutableMapOf<String, Any>("route" to "chats", "reduceMotion" to reduceMotion(), "androidWorkspace" to true)
            initData["androidRichContent"] = true
            pairLink(intent)?.let { initData["pairLink"] = it }
            consumePendingThread()?.let { initData["openThread"] = it }
            view.renderTemplateUrl("main.lynx", initData)
        } catch (_: java.io.IOException) {
            showMessage("UI bundle not built\n\nBuild apps/lynx first, then rebuild the Android app.")
        }
    }

    private fun reduceMotion() =
        Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) == 0f

    override fun onResume() {
        super.onResume()
        RunService.sync(applicationContext)
        foreground = WeakReference(this)
        val props = mutableMapOf<String, Any>("reduceMotion" to reduceMotion())
        workspaceReturn?.let {
            props["workspaceReturn"] = it
            workspaceReturn = null
        }
        consumePendingThread()?.let { props["openThread"] = it }
        lynxView?.updateGlobalProps(props)
    }

    private fun consumePendingThread(): String? {
        val queued = pendingThread
        pendingThread = null
        return queued
    }

    override fun onPause() {
        if (foreground.get() === this) foreground.clear()
        super.onPause()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        pairLink(intent)?.let { link ->
            lynxView?.updateGlobalProps(mapOf("route" to "chats", "pairLink" to link))
        }
        // When already resumed no onResume follows this intent, so the queued
        // notification open is pushed here as well as in onResume.
        consumePendingThread()?.let {
            lynxView?.updateGlobalProps(mapOf("openThread" to it))
        }
    }

    private fun pairLink(intent: Intent?): String? {
        if (intent?.action != Intent.ACTION_VIEW) return null
        val data = intent.data ?: return null
        val scheme = data.scheme?.lowercase() ?: return null
        if (scheme !in setOf("hermescompanion", "hc", "interfrange") || data.host != "pair") return null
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
