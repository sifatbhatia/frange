@file:OptIn(
    androidx.compose.foundation.layout.ExperimentalLayoutApi::class,
    androidx.compose.material3.ExperimentalMaterial3Api::class,
    androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class,
)

package app.frange.ui.exp

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import app.frange.mobile.R
import app.frange.store.SettingsModel
import app.frange.store.WorkspaceViewModel
import app.frange.ui.SettingsSheet
import app.frange.ui.Theme

/** M3 dark scheme built on the app palette so native chrome and content agree. */
private val ExpColors = darkColorScheme(
    primary = Theme.accent,
    onPrimary = Theme.expCanvas,
    secondaryContainer = Theme.raised,
    onSecondaryContainer = Theme.textBright,
    background = Theme.canvas,
    onBackground = Theme.text,
    surface = Theme.canvas,
    onSurface = Theme.text,
    surfaceVariant = Theme.raised,
    onSurfaceVariant = Theme.textDim,
    surfaceContainer = Theme.bg,
    outline = Theme.borderStrong,
)

/**
 * The experimental root is a standard Material 3 scaffold: top app bar, native
 * navigation bar, system insets. Existing chats/bots/automation screens are
 * embedded unchanged; the shell owns only navigation chrome and lifecycle.
 */
@Composable
fun ExpShell(
    vm: WorkspaceViewModel,
    settings: SettingsModel,
    disconnect: () -> Unit,
    changeAddress: suspend (String, String) -> Unit,
) {
    var tab by remember { mutableStateOf(ExpTab.Chats) }
    var showSettings by remember { mutableStateOf(false) }
    var chatDetail by remember { mutableStateOf(false) }
    val imeVisible = WindowInsets.isImeVisible

    // ChatModel stays alive on other tabs, so the shell owns the foreground hint.
    val lifecycleOwner = androidx.compose.ui.platform.LocalLifecycleOwner.current
    DisposableEffect(lifecycleOwner) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            when (event) {
                androidx.lifecycle.Lifecycle.Event.ON_RESUME -> vm.chat.setForeground(true)
                androidx.lifecycle.Lifecycle.Event.ON_PAUSE -> vm.chat.setForeground(false)
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    // Notification taps and bot DMs always land in Chats.
    LaunchedEffect(vm.chat.threadID, vm.chat.selection) { tab = ExpTab.Chats }
    BackHandler(enabled = tab != ExpTab.Chats) { tab = ExpTab.Chats }

    MaterialExpressiveTheme(
        colorScheme = ExpColors,
        motionScheme = MotionScheme.expressive(),
    ) {
        Scaffold(
            containerColor = Theme.canvas,
            topBar = {
                TopAppBar(
                    title = {
                        Text(
                            if (tab == ExpTab.Chats && chatDetail) vm.chat.title else tab.label,
                            maxLines = 1,
                            overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                        )
                    },
                    navigationIcon = {
                        if (tab == ExpTab.Chats && chatDetail) {
                            IconButton(onClick = { chatDetail = false }) {
                                Icon(
                                    painterResource(R.drawable.ic_back),
                                    contentDescription = "Back to conversations",
                                )
                            }
                        }
                    },
                    actions = {
                        IconButton(onClick = { showSettings = true }) {
                            Icon(painterResource(R.drawable.ic_settings_thin), contentDescription = "Settings")
                        }
                    },
                )
            },
            bottomBar = {
                // The composer owns the keyboard; the bar steps aside while typing.
                if (!imeVisible) {
                    LiquidTabBar(
                        selected = tab,
                        onSelect = {
                            // Tapping Chats again returns from a conversation to the list.
                            if (it == ExpTab.Chats && tab == ExpTab.Chats) chatDetail = false else tab = it
                        },
                    )
                }
            },
        ) { padding ->
            Box(
                Modifier
                    .fillMaxSize()
                    .padding(padding)
                    .consumeWindowInsets(padding),
            ) {
                when (tab) {
                    ExpTab.Chats -> ExpChatsTab(
                        vm = vm,
                        settings = settings,
                        detail = chatDetail,
                        onDetail = { chatDetail = it },
                    )
                    ExpTab.Bots -> ExpBotsTab(vm, openChats = { tab = ExpTab.Chats; chatDetail = true })
                    ExpTab.Automations -> ExpAutomationTab(client = vm.client)
                }
            }
        }

        if (showSettings) {
            SettingsSheet(
                client = vm.client,
                settings = settings,
                onDismiss = { showSettings = false },
                disconnect = disconnect,
                onChangeAddress = changeAddress,
            )
        }
    }
}
