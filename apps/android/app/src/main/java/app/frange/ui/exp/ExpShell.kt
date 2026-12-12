@file:OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)

package app.frange.ui.exp

import androidx.activity.compose.BackHandler
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.slideInVertically
import androidx.compose.animation.slideOutVertically
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.mobile.R
import app.frange.store.SettingsModel
import app.frange.store.WorkspaceViewModel
import app.frange.ui.AutomationScreen
import app.frange.ui.InterfrangeIconAction
import app.frange.ui.SettingsSheet
import app.frange.ui.Theme
import app.frange.ui.WorkspaceView

private val CardCorner = 26.dp
private val CardMarginHorizontal = 18.dp
private val CardMarginBottom = 96.dp
private val CapsuleBottomMargin = 16.dp

/**
 * The opt-in shell owns only navigation chrome. Existing chats, bots and automation
 * screens remain the source of truth for their data and actions.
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
    val imeVisible = WindowInsets.isImeVisible

    // ChatModel is still alive when another tab is visible, so the shell owns the
    // foreground hint instead of relying on the embedded classic root.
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

    // Notification taps and bot DMs always land in Chats, not behind another tab.
    LaunchedEffect(vm.chat.threadID, vm.chat.selection) {
        tab = ExpTab.Chats
    }
    BackHandler(enabled = tab != ExpTab.Chats) { tab = ExpTab.Chats }

    Box(Modifier.fillMaxSize().background(Theme.expCanvas)) {
        Column(Modifier.fillMaxSize()) {
            ExpHeader(onSettings = { showSettings = true })
            Box(
                Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .navigationBarsPadding(),
            ) {
                val cardBottom by animateDpAsState(
                    targetValue = if (imeVisible) 0.dp else CardMarginBottom,
                    animationSpec = tween(220),
                    label = "experimental-card-bottom",
                )
                val hairline = with(LocalDensity.current) { (1f / density).dp }
                Box(
                    Modifier
                        .fillMaxSize()
                        .padding(horizontal = CardMarginHorizontal)
                        .padding(bottom = cardBottom)
                        .clip(RoundedCornerShape(CardCorner))
                        .background(Theme.expCard)
                        .border(hairline, Theme.expCardBorder, RoundedCornerShape(CardCorner)),
                ) {
                    when (tab) {
                        ExpTab.Chats -> Box(
                            Modifier.fillMaxSize().padding(horizontal = 8.dp),
                        ) {
                            WorkspaceView(
                                vm = vm,
                                settings = settings,
                                disconnect = disconnect,
                                embedded = true,
                                changeAddress = changeAddress,
                            )
                        }
                        ExpTab.Bots -> ExpBotsTab(vm, openChats = { tab = ExpTab.Chats })
                        ExpTab.Automations -> AutomationScreen(
                            client = vm.client,
                            onBack = { tab = ExpTab.Chats },
                            embedded = true,
                        )
                    }
                }

                androidx.compose.animation.AnimatedVisibility(
                    visible = !imeVisible,
                    modifier = Modifier.align(Alignment.BottomCenter),
                    enter = slideInVertically(initialOffsetY = { it / 2 }) + fadeIn(),
                    exit = slideOutVertically(targetOffsetY = { it / 2 }) + fadeOut(),
                ) {
                    LiquidTabBar(
                        selected = tab,
                        onSelect = { tab = it },
                        modifier = Modifier.padding(bottom = CapsuleBottomMargin),
                    )
                }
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

@Composable
private fun ExpHeader(onSettings: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .statusBarsPadding()
            .height(56.dp)
            .padding(horizontal = 20.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Image(
            painterResource(R.drawable.emblem),
            contentDescription = null,
            modifier = Modifier.width(23.dp).height(22.3.dp),
        )
        Spacer(Modifier.width(10.dp))
        androidx.compose.material3.Text(
            "Interfrange",
            style = Theme.body.copy(
                fontSize = 20.sp,
                fontWeight = FontWeight.Light,
                color = Theme.textBright,
                letterSpacing = 0.1.sp,
            ),
            maxLines = 1,
        )
        Spacer(Modifier.weight(1f))
        InterfrangeIconAction(
            icon = R.drawable.ic_settings_thin,
            label = "Settings",
            onClick = onSettings,
            tint = Theme.text,
        )
    }
}
