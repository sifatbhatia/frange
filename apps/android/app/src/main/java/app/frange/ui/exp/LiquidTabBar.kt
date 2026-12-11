package app.frange.ui.exp

import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.frange.mobile.R
import app.frange.ui.Theme

/** The experimental shell's destinations, in capsule order. */
enum class ExpTab(val icon: Int, val label: String) {
    Bots(R.drawable.ic_tab_bots, "Bots"),
    Chats(R.drawable.ic_tab_chats, "Chats"),
    Automations(R.drawable.ic_tab_automations, "Automations"),
}

private val BarHeight = 64.dp
private val PillWidth = 58.dp
private val PillHeight = 40.dp
private val CapsuleHorizontalMargin = 24.dp

/**
 * The floating navigation capsule: a translucent dark glass pill with a hairline edge and a
 * soft shadow, holding the three shell tabs. Selection is intentionally quiet — an 8–10%
 * white pill and a slightly brighter icon, never a saturated accent wash.
 */
@Composable
fun LiquidTabBar(
    selected: ExpTab,
    onSelect: (ExpTab) -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = CircleShape
    val hairline = with(LocalDensity.current) { (1f / density).dp }
    Box(modifier.fillMaxWidth().padding(horizontal = CapsuleHorizontalMargin)) {
        BoxWithConstraints(
            Modifier
                .fillMaxWidth()
                .height(BarHeight)
                .shadow(12.dp, shape, clip = false)
                .background(
                    Brush.verticalGradient(listOf(Theme.expGlassTop, Theme.expGlassBottom)),
                    shape,
                )
                .border(hairline, Theme.expGlassBorder, shape),
        ) {
            val slotWidth = maxWidth / 3
            val pillX by animateDpAsState(
                targetValue = slotWidth * selected.ordinal + (slotWidth - PillWidth) / 2,
                animationSpec = spring(
                    dampingRatio = Spring.DampingRatioNoBouncy,
                    stiffness = Spring.StiffnessLow,
                ),
                label = "liquid-tab-pill",
            )
            Box(
                Modifier
                    .align(Alignment.CenterStart)
                    .offset(x = pillX)
                    .width(PillWidth)
                    .height(PillHeight)
                    .clip(CircleShape)
                    .background(Theme.expPill),
            )
            Row(Modifier.fillMaxWidth()) {
                for (tab in ExpTab.entries) {
                    val active = tab == selected
                    val iconAlpha by animateFloatAsState(
                        targetValue = if (active) 1f else 0.72f,
                        label = "liquid-tab-icon-alpha",
                    )
                    Box(
                        Modifier
                            .width(slotWidth)
                            .fillMaxHeight()
                            .clip(CircleShape)
                            .selectable(
                                selected = active,
                                interactionSource = remember { androidx.compose.foundation.interaction.MutableInteractionSource() },
                                indication = null,
                                role = Role.Tab,
                                onClick = { onSelect(tab) },
                            )
                            .semantics { contentDescription = tab.label },
                        contentAlignment = Alignment.Center,
                    ) {
                        Icon(
                            painterResource(tab.icon),
                            contentDescription = null,
                            tint = Color.Unspecified,
                            modifier = Modifier.size(22.dp).alpha(iconAlpha),
                        )
                    }
                }
            }
        }
    }
}
