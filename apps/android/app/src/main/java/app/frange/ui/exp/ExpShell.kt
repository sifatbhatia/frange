@file:OptIn(
    androidx.compose.foundation.layout.ExperimentalLayoutApi::class,
    androidx.compose.material3.ExperimentalMaterial3ExpressiveApi::class,
)

package app.frange.ui.exp

import androidx.activity.compose.BackHandler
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
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.isImeVisible
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialExpressiveTheme
import androidx.compose.material3.MotionScheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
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
import app.frange.ui.InterfrangeIconAction
import app.frange.ui.SettingsSheet
import app.frange.ui.Theme
import app.frange.ui.WorkspaceView

private val CardCorner = 26.dp
private val CardMarginHorizontal = 18.dp
// Keep the reference's visible gap between the content panel and navigation.
private val CardMarginBottom = 96.dp
private val CapsuleBottomMargin = 16.dp

private val ExpMaterialColors = darkColorScheme(
    primary = Theme.accent,
    onPrimary = Theme.expCanvas,
    background = Theme.expCanvas,
    onBackground = Theme.text,
    surface = Theme.expCard,
    onSurface = Theme.text,
    surfaceVariant = Theme.expRow,
    onSurfaceVariant = Theme.textDim,
    outline = Theme.borderStrong,
)

/**
 * The experimental root scaffold: a near-black stage, a thin wordmark header with the
 * settings gear top-right, and one large rounded content card the existing screens are
 * embedded into. The floating capsule sits below the card and steps
 * aside while the keyboard is open so it never covers the composer.
 *
 * Everything inside the card is an existing screen — the shell only reframes navigation.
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

    // The Chats tab carries the workspace's own foreground binding, but it leaves
    // composition on the other tabs — the shell is the always-present root, so it owns
    // the binding too (the monitor treats repeat calls as no-ops).
    val lifecycleOwner = androidx.compose.ui.platform.LocalLifecycleOwner.current
    androidx.compose.runtime.DisposableEffect(lifecycleOwner) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) vm.chat.setForeground(true)
            if (event == androidx.lifecycle.Lifecycle.Event.ON_PAUSE) vm.chat.setForeground(false)
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }

    // A chat opened behind the shell — a notification tap, a DM from a bot page — belongs
    // to the Chats tab; follow it there. Fires only on change, never on first composition.
    LaunchedEffect(vm.chat.threadID, vm.chat.selection) {
        tab = ExpTab.Chats
    }

    BackHandler(enabled = tab != ExpTab.Chats) { tab = ExpTab.Chats }

    MaterialExpressiveTheme(
        colorScheme = ExpMaterialColors,
        motionScheme = MotionScheme.expressive(),
    ) {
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
                        label = "exp-dock-inset",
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
                        // The shell accounts for the system bars once at its own edges; embedded
                        // screens keep their insets-aware padding for the classic shell, so the
                        // consumed bars must not pad them twice in here. The IME is left alone:
                        // the chat composer still needs it.
                        Box(
                            Modifier
                                .fillMaxSize()
                                .consumeWindowInsets(WindowInsets.statusBars)
                                .consumeWindowInsets(WindowInsets.navigationBars)
                                .padding(top = 8.dp),
                        ) {
                            when (tab) {
                                ExpTab.Bots -> ExpBotsTab(vm, openChats = { tab = ExpTab.Chats })
                                ExpTab.Chats -> Box(Modifier.fillMaxSize().padding(horizontal = 8.dp)) {
                                    WorkspaceView(vm, settings, disconnect, embedded = true, changeAddress = changeAddress)
                                }
                                ExpTab.Automations -> ExpAutomationTab(client = vm.client)
                            }
                        }
                    }
                    // Fully qualified: inside this Box the unqualified name resolves to the
                    // ColumnScope extension from the outer Column, which has no receiver here.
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
        Text(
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
