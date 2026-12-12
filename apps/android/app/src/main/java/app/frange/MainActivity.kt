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
import androidx.lifecycle.viewmodel.compose.viewModel
import app.frange.kit.RunNotifier
import app.frange.store.PairingModel
import app.frange.store.SettingsModel
import app.frange.store.WorkspaceViewModel
import app.frange.ui.PairingView
import app.frange.ui.Theme
import app.frange.ui.WorkspaceView
import app.frange.ui.exp.ExpShell

class MainActivity : ComponentActivity() {
    private val deepLink = mutableStateOf<Intent?>(null)

    @androidx.camera.core.ExperimentalGetImage
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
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
                    if (settings.experimentalUi) {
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
                } else {
                    PairingView(pairing)
                }
            }
        }
    }

    override fun onStart() {
        super.onStart()
        RunNotifier.appInForeground = true
    }

    override fun onStop() {
        RunNotifier.appInForeground = false
        super.onStop()
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        deepLink.value = intent
        handleRunIntent(intent)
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
