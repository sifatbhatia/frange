package app.frange

import android.content.Intent
import android.os.Bundle
import android.view.HapticFeedbackConstants
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import androidx.lifecycle.viewmodel.compose.viewModel
import app.frange.kit.RunNotifier
import app.frange.store.ChatModel
import app.frange.store.PairingModel
import app.frange.store.SettingsModel
import app.frange.store.WorkspaceViewModel
import app.frange.ui.PairingView
import app.frange.ui.LynxWorkspace
import app.frange.ui.Theme
import app.frange.ui.WorkspaceView
import app.frange.ui.exp.ExpShell
import org.json.JSONObject

class MainActivity : ComponentActivity() {
    private val deepLink = mutableStateOf<Intent?>(null)
    private var returnChat: ChatModel? = null
    private val lynxRoute get() = intent.getStringExtra("lynxRoute")

    @androidx.camera.core.ExperimentalGetImage
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (forwardRunIntent(intent)) return
        enableEdgeToEdge()
        Theme.light = FrangeHostModule.stored(this, "frange.appearance") == "light"
        WindowCompat.getInsetsController(window, window.decorView).apply {
            isAppearanceLightStatusBars = Theme.light
            isAppearanceLightNavigationBars = Theme.light
        }
        deepLink.value = intent
        handleRunIntent(intent)
        setContent {
            val pairing: PairingModel = viewModel()
            val settings: SettingsModel = viewModel()

            val view = LocalView.current
            LaunchedEffect(Unit) {
                settings.haptic = { view.performHapticFeedback(HapticFeedbackConstants.KEYBOARD_TAP) }
            }

            LaunchedEffect(deepLink.value) {
                deepLink.value?.dataString?.let { pairing.applyLink(it) }
            }

            LaunchedEffect(pairing.connection) {
                RunService.sync(applicationContext)
                if (pairing.connection != null) settings.play(SettingsModel.Sound.Connected)
                else if (pairing.error != null) settings.play(SettingsModel.Sound.Lost)
            }

            Box(Modifier.fillMaxSize().background(Theme.canvas)) {
                val client = pairing.client
                val connection = pairing.connection
                if (client != null && connection != null) {
                    val workspace: WorkspaceViewModel = viewModel(key = connection.toString()) {
                        WorkspaceViewModel(client, settings)
                    }
                    if (lynxRoute != null) {
                        LynxWorkspace(
                            route = lynxRoute.orEmpty(),
                            destination = intent.getStringExtra("lynxDestination").orEmpty(),
                            draft = intent.getStringExtra("lynxDraft").orEmpty(),
                            workspace = workspace,
                            settings = settings,
                            pairing = pairing,
                            onChatReady = { returnChat = it },
                            close = ::finish,
                        )
                    } else if (settings.experimentalUi) {
                        ExpShell(
                            vm = workspace,
                            settings = settings,
                            disconnect = pairing::disconnect,
                            changeAddress = pairing::changeAddress,
                        )
                    } else {
                        WorkspaceView(
                            workspace,
                            settings,
                            disconnect = pairing::disconnect,
                            changeAddress = pairing::changeAddress,
                        )
                    }
                } else if (lynxRoute != null) {
                    LaunchedEffect(Unit) { finish() }
                } else {
                    PairingView(pairing)
                }
            }
        }
    }

    override fun finish() {
        if (lynxRoute != null) {
            val result = JSONObject().put("revision", System.nanoTime().toString())
            returnChat?.takeUnless { it.opening || it.isTerminal }?.let { chat ->
                val selection = chat.selection
                val kind = when {
                    selection?.startsWith("bot:") == true -> "bot"
                    selection?.startsWith("agentThread:") == true -> "agent"
                    chat.hasServerThread -> "thread"
                    else -> "new"
                }
                result.put("destination", JSONObject()
                    .put("kind", kind)
                    .put("id", selection?.substringAfter(':') ?: chat.threadID)
                    .put("title", chat.title.takeUnless { it == "Interfrange" }.orEmpty())
                    .put("recipient", chat.agentName ?: if (kind == "bot") chat.title else "Hermes"))
                result.put("draft", chat.draft)
                result.put("model", chat.modelName)
            }
            LynxUiActivity.workspaceReturn = result.toString()
        }
        super.finish()
        if (lynxRoute != null) {
            @Suppress("DEPRECATION")
            overridePendingTransition(0, 0)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        if (forwardRunIntent(intent)) return
        deepLink.value = intent
        handleRunIntent(intent)
    }

    // Notification taps arrive only here: MainActivity is not exported, so these
    // extras are trusted app-internal data. The exported Lynx activity never reads
    // them; the payload crosses through the companion instead.
    private fun forwardRunIntent(intent: Intent?): Boolean {
        if (intent?.action != RunService.ACTION_OPEN_THREAD) return false
        val threadId = intent.getStringExtra(RunService.EXTRA_THREAD_ID)
        if (threadId.isNullOrBlank()) return false
        LynxUiActivity.queueOpenThread(
            threadId,
            intent.getStringExtra(RunService.EXTRA_SELECTION),
            intent.getStringExtra(RunService.EXTRA_TITLE),
        )
        LynxUiActivity.workspaceReturn = null
        startActivity(Intent(this, LynxUiActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        // Bypass the overridden finish(): it would persist a stale workspaceReturn
        // that outranks nothing here but could mask the notification payload.
        super.finish()
        return true
    }

    private fun handleRunIntent(intent: Intent?) {
        if (intent?.action != RunService.ACTION_OPEN_THREAD) return
        val threadId = intent.getStringExtra(RunService.EXTRA_THREAD_ID) ?: return
        RunNotifier.requestOpen(
            threadId,
            intent.getStringExtra(RunService.EXTRA_SELECTION),
            intent.getStringExtra(RunService.EXTRA_TITLE) ?: "Interfrange",
        )
    }
}
