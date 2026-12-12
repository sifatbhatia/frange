package app.frange.ui.exp

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import androidx.compose.ui.unit.dp
import app.frange.kit.BotDetailParser
import app.frange.kit.BotPresenceState
import app.frange.kit.BotSummary
import app.frange.store.BotDetailModel
import app.frange.store.ChatModel
import app.frange.store.WorkspaceViewModel
import app.frange.ui.BotDetailScreen
import app.frange.ui.presenceColor
import kotlinx.coroutines.launch

/**
 * Bots tab as a standard Material 3 list: headline/supporting text rows on the
 * theme surface, tonal dividers, and the existing native bot detail screen.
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
            embedded = true,
        )
        return
    }

    Column(Modifier.fillMaxSize().background(MaterialTheme.colorScheme.surface)) {
        androidx.compose.foundation.layout.Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                "Bots",
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = { scope.launch { sidebar.refreshCatalogue() } }) { Text("Refresh") }
        }
        val bots = sidebar.bots.filter { it.name != null }
        when {
            bots.isEmpty() -> Text(
                if (loaded) "No bots reported." else "Loading bots…",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )
            else -> LazyColumn(Modifier.fillMaxWidth().weight(1f)) {
                items(bots, key = { it.name!! }) { entry ->
                    val name = entry.name ?: return@items
                    val presence = sidebar.botPresence[name] ?: BotPresenceState.Unknown
                    ListItem(
                        headlineContent = { Text(entry.title ?: name, maxLines = 1) },
                        supportingContent = {
                            val subtitle = entry.description?.ifBlank { null } ?: entry.preview?.ifBlank { null }
                            if (subtitle != null) Text(subtitle, maxLines = 2)
                        },
                        trailingContent = {
                            if (presence != BotPresenceState.None && presence != BotPresenceState.Unknown) {
                                Box(
                                    Modifier
                                        .size(10.dp)
                                        .clip(CircleShape)
                                        .background(presenceColor(presence))
                                        .semantics { contentDescription = BotDetailParser.presenceLabel(presence) },
                                )
                            }
                        },
                        colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surface),
                        modifier = Modifier.clickable { activeBot = entry },
                    )
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
                }
            }
        }
    }
}
