package app.frange.ui.exp

import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import app.frange.mobile.R

/** The experimental shell's destinations, in navigation-bar order. */
enum class ExpTab(val icon: Int, val label: String) {
    Bots(R.drawable.ic_tab_bots, "Bots"),
    Chats(R.drawable.ic_tab_chats, "Chats"),
    Automations(R.drawable.ic_tab_automations, "Automations"),
}

/**
 * Standard Material 3 navigation bar: tonal active indicator, icon + label per
 * destination, system navigation insets handled by the Scaffold that hosts it.
 */
@Composable
fun LiquidTabBar(
    selected: ExpTab,
    onSelect: (ExpTab) -> Unit,
    modifier: Modifier = Modifier,
) {
    NavigationBar(modifier = modifier) {
        for (tab in ExpTab.entries) {
            NavigationBarItem(
                selected = tab == selected,
                onClick = { onSelect(tab) },
                icon = { Icon(painterResource(tab.icon), contentDescription = tab.label) },
                label = { Text(tab.label) },
            )
        }
    }
}
