package app.frange.ui.exp

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.FloatingToolbarDefaults
import androidx.compose.material3.HorizontalFloatingToolbar
import androidx.compose.material3.Icon
import androidx.compose.material3.ToggleButton
import androidx.compose.material3.ToggleButtonSize
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import app.frange.mobile.R

/** The experimental shell's destinations, in toolbar order. */
enum class ExpTab(val icon: Int, val label: String) {
    Bots(R.drawable.ic_tab_bots, "Bots"),
    Chats(R.drawable.ic_tab_chats, "Chats"),
    Automations(R.drawable.ic_tab_automations, "Automations"),
}

/**
 * Material 3 Expressive floating toolbar. Selection morphs between Material shapes and the
 * selected tab gets its own tonal state; no custom haze/glass or hand-drawn pill is needed.
 */
@Composable
fun LiquidTabBar(
    selected: ExpTab,
    onSelect: (ExpTab) -> Unit,
    modifier: Modifier = Modifier,
) {
    HorizontalFloatingToolbar(
        expanded = true,
        modifier = modifier.padding(horizontal = 24.dp),
        colors = FloatingToolbarDefaults.vibrantFloatingToolbarColors(),
        contentPadding = PaddingValues(4.dp),
    ) {
        for (tab in ExpTab.entries) {
            val active = tab == selected
            ToggleButton(
                checked = active,
                onCheckedChange = { if (it) onSelect(tab) },
                buttonSize = ToggleButtonSize.Small,
                contentPadding = PaddingValues(10.dp),
            ) {
                Icon(painter = painterResource(tab.icon), contentDescription = tab.label)
            }
        }
    }
}
