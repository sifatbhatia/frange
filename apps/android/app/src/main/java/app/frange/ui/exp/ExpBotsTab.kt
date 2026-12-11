package app.frange.ui.exp

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.kit.BotDetailParser
import app.frange.kit.BotPresenceState
import app.frange.kit.BotSummary
import app.frange.store.BotDetailModel
import app.frange.store.ChatModel
import app.frange.store.WorkspaceViewModel
import app.frange.ui.BotDetailScreen
import app.frange.ui.InterfrangeAction
import app.frange.ui.Theme
import app.frange.ui.presenceColor
import kotlinx.coroutines.launch

/**
 * The Bots tab: a simple list of the bridge's bots opening the existing BotDetailScreen.
 * The catalogue refresh is driven here because the sidebar's own refresh loop lives in the
 * Chats tab and is not composed while this tab is showing.
 */
@Composable
fun ExpBotsTab(vm: WorkspaceViewModel, openChats: () -> Unit) {
    val sidebar = vm.sidebar
    val scope = rememberCoroutineScope()
    var activeBot by remember { mutableStateOf<BotSummary?>(null) }
    var loaded by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        sidebar.refreshCatalogue()
        loaded = true
    }

    val bot = activeBot
    val profile = bot?.name
    if (bot != null && profile != null) {
        val title = bot.title ?: profile
        val detailModel = remember(vm.client, profile, bot.canonicalId) {
            BotDetailModel(
                client = vm.client,
                profile = profile,
                title = title,
                canonicalId = bot.canonicalId,
                initialPresence = sidebar.botPresence[profile] ?: BotPresenceState.Unknown,
            )
        }
        BackHandler { activeBot = null }
        BotDetailScreen(
            model = detailModel,
            livePresence = sidebar.botPresence[profile],
            onBack = { activeBot = null },
            onOpenDm = {
                vm.chat.open(ChatModel.Destination.Bot(profile, title))
                openChats()
            },
        )
        return
    }

    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "Bots",
                style = Theme.body.copy(fontSize = 17.sp, fontWeight = FontWeight.Light, color = Theme.textBright),
                modifier = Modifier.weight(1f),
            )
            InterfrangeAction(onClick = { scope.launch { sidebar.refreshCatalogue() } }) {
                Text("Refresh", style = Theme.body.copy(fontSize = 12.sp, color = Theme.textDim))
            }
        }
        val bots = sidebar.bots.filter { it.name != null }
        when {
            bots.isEmpty() -> Text(
                if (loaded) "No bots reported." else "Loading bots…",
                style = Theme.body.copy(fontSize = 13.sp, color = Theme.textFaint),
                modifier = Modifier.padding(horizontal = 18.dp, vertical = 8.dp),
            )
            else -> LazyColumn(Modifier.fillMaxWidth().weight(1f)) {
                items(bots, key = { it.name!! }) { entry ->
                    val name = entry.name ?: return@items
                    ExpBotRow(
                        bot = entry,
                        presence = sidebar.botPresence[name] ?: BotPresenceState.Unknown,
                        onClick = { activeBot = entry },
                    )
                }
            }
        }
    }
}

@Composable
private fun ExpBotRow(bot: BotSummary, presence: BotPresenceState, onClick: () -> Unit) {
    val title = bot.title ?: bot.name ?: "Bot"
    val subtitle = bot.description?.ifBlank { null } ?: bot.preview?.ifBlank { null }
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onClick,
            )
            .padding(horizontal = 20.dp, vertical = 17.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                title,
                style = Theme.body.copy(fontSize = 15.sp, color = Theme.text),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (subtitle != null) {
                Text(
                    subtitle,
                    style = Theme.body.copy(fontSize = 12.sp, color = Theme.textFaint),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        if (presence != BotPresenceState.None) {
            Box(
                Modifier
                    .padding(start = 12.dp)
                    .size(9.dp)
                    .clip(CircleShape)
                    .background(presenceColor(presence))
                    .semantics { contentDescription = BotDetailParser.presenceLabel(presence) },
            )
        }
    }
}
