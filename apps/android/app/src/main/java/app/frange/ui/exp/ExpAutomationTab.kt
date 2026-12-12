@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.frange.ui.exp

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.FilterChip
import androidx.compose.material3.FilledTonalButton
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ListItem
import androidx.compose.material3.ListItemDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Switch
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
import androidx.compose.ui.unit.dp
import app.frange.bridge.BridgeClient
import app.frange.bridge.BridgeFailure
import app.frange.kit.AutomationItem
import app.frange.kit.AutomationParser
import app.frange.kit.KanbanTaskDetail
import app.frange.kit.jsonString
import kotlinx.coroutines.launch

private val AUTOMATION_GROUPS = listOf(
    "all" to "All",
    "scheduled" to "Scheduled",
    "running" to "Running",
    "needs_you" to "Needs you",
    "review" to "Review",
    "done" to "Done",
    "paused" to "Paused",
)

/**
 * Automation inside the experimental shell, built from standard Material 3
 * components: filter chips, a switch, tonal cards with list rows. Data and
 * actions mirror the classic AutomationScreen exactly.
 */
@Composable
fun ExpAutomationTab(client: BridgeClient) {
    val scope = rememberCoroutineScope()
    var allItems by remember { mutableStateOf<List<AutomationItem>>(emptyList()) }
    var selectedGroup by remember { mutableStateOf("all") }
    var includeArchived by remember { mutableStateOf(false) }
    var sourceSummary by remember { mutableStateOf("Loading automation sources…") }
    var error by remember { mutableStateOf<String?>(null) }
    var loading by remember { mutableStateOf(false) }
    var mutating by remember { mutableStateOf(false) }
    var selectedItem by remember { mutableStateOf<AutomationItem?>(null) }
    var selectedDetail by remember { mutableStateOf<KanbanTaskDetail?>(null) }
    var showNewJob by remember { mutableStateOf(false) }
    var confirmRemove by remember { mutableStateOf<AutomationItem?>(null) }

    suspend fun load() {
        loading = true
        error = null
        try {
            val snap = client.automationList(includeArchived)
            allItems = snap.items
            sourceSummary = AutomationParser.buildSourceSummary(snap)
        } catch (e: Exception) {
            error = "Couldn’t load automation — ${BridgeFailure.friendly(e, client.host)}"
        } finally {
            loading = false
        }
    }

    LaunchedEffect(includeArchived) { load() }

    LaunchedEffect(selectedItem?.id) {
        selectedDetail = null
        val item = selectedItem
        if (item != null && item.isKanban && item.boardSlug != null && item.taskId != null) {
            selectedDetail = runCatching { client.automationKanbanTaskDetail(item.boardSlug, item.taskId) }.getOrNull()
        }
    }

    val filtered = remember(allItems, selectedGroup) {
        AutomationParser.filterByGroup(allItems, selectedGroup)
    }

    Column(Modifier.fillMaxSize().padding(horizontal = 16.dp)) {
        Row(
            Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            Text(
                "Automation",
                style = MaterialTheme.typography.titleLarge,
                color = MaterialTheme.colorScheme.onSurface,
                modifier = Modifier.weight(1f),
            )
            FilledTonalButton(onClick = { showNewJob = true }) { Text("New job") }
            TextButton(onClick = { scope.launch { load() } }) { Text("Refresh") }
        }

        Text(
            sourceSummary,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            maxLines = 2,
        )
        error?.let {
            Text(
                it,
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.error,
                modifier = Modifier.padding(top = 6.dp),
            )
        }

        Row(
            Modifier
                .fillMaxWidth()
                .padding(top = 12.dp)
                .horizontalScroll(rememberScrollState()),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            for ((key, label) in AUTOMATION_GROUPS) {
                FilterChip(
                    selected = selectedGroup == key,
                    onClick = { selectedGroup = key },
                    label = { Text(label) },
                )
            }
        }

        Row(
            Modifier.fillMaxWidth().padding(top = 8.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Switch(checked = includeArchived, onCheckedChange = { includeArchived = it })
            Text(
                "Show archived",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurface,
            )
        }

        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)

        if (!loading && filtered.isEmpty()) {
            Text(
                "No automation items in this view.",
                style = MaterialTheme.typography.bodyMedium,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(vertical = 22.dp),
            )
        } else {
            LazyColumn(
                Modifier.weight(1f).padding(top = 12.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(filtered, key = { it.id }) { item ->
                    Card(
                        onClick = { selectedItem = item },
                        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
                    ) {
                        ListItem(
                            headlineContent = { Text(item.title, maxLines = 1) },
                            supportingContent = {
                                Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                    Text(
                                        "${item.sourceBadge}  ·  ${item.statusBadge}",
                                        style = MaterialTheme.typography.labelMedium,
                                        color = if (item.needsAttention) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
                                    )
                                    Text(item.subtitle, style = MaterialTheme.typography.bodySmall, maxLines = 2)
                                }
                            },
                            trailingContent = {
                                if (item.isCron && item.jobId != null) {
                                    TextButton(
                                        enabled = !mutating,
                                        onClick = {
                                            if (!mutating) {
                                                mutating = true
                                                scope.launch {
                                                    try {
                                                        val params = mutableMapOf(
                                                            "action" to jsonString(if (item.enabled) "pause" else "resume"),
                                                            "job_id" to jsonString(item.jobId.orEmpty()),
                                                        )
                                                        item.scopedProfile?.let { params["profile"] = jsonString(it) }
                                                        client.automationCron(params)
                                                        load()
                                                    } catch (e: Exception) {
                                                        error = "Couldn’t update job — ${BridgeFailure.friendly(e, client.host)}"
                                                    } finally {
                                                        mutating = false
                                                    }
                                                }
                                            }
                                        },
                                    ) { Text(item.toggleLabel) }
                                }
                            },
                            colors = ListItemDefaults.colors(containerColor = MaterialTheme.colorScheme.surfaceContainer),
                        )
                    }
                }
            }
        }
    }

    selectedItem?.let { item ->
        AlertDialog(
            onDismissRequest = { selectedItem = null },
            title = { Text(item.title) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${item.sourceBadge}  ·  ${item.statusBadge}", style = MaterialTheme.typography.labelMedium)
                    if (item.isCron) {
                        Text(item.subtitle, style = MaterialTheme.typography.bodyMedium)
                        item.promptPreview?.let {
                            Text("Prompt preview (read-only):", style = MaterialTheme.typography.labelMedium)
                            Text(it, style = MaterialTheme.typography.bodyMedium)
                        }
                        Text("Cron actions: pause, resume, remove.", style = MaterialTheme.typography.bodySmall)
                    } else {
                        val detail = selectedDetail
                        if (detail != null) {
                            if (detail.base.parentIds.isNotEmpty()) Text("Parents: ${detail.base.parentIds.joinToString(", ")}", style = MaterialTheme.typography.bodySmall)
                            if (detail.base.childIds.isNotEmpty()) Text("Children: ${detail.base.childIds.joinToString(", ")}", style = MaterialTheme.typography.bodySmall)
                            detail.body?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
                            detail.result?.let { Text("Result: $it", style = MaterialTheme.typography.bodyMedium) }
                            for (run in detail.runs) {
                                Text("${run.header}: ${run.detail}", style = MaterialTheme.typography.bodySmall)
                            }
                        } else {
                            Text("Loading task detail…", style = MaterialTheme.typography.bodySmall)
                        }
                        Text("Local read-only kanban view.", style = MaterialTheme.typography.bodySmall)
                    }
                }
            },
            confirmButton = {
                if (item.isCron) {
                    TextButton(onClick = { if (!mutating) { confirmRemove = item; selectedItem = null } }) {
                        Text("Remove", color = MaterialTheme.colorScheme.error)
                    }
                } else {
                    TextButton(onClick = { selectedItem = null }) { Text("Close") }
                }
            },
            dismissButton = {
                if (item.isCron) {
                    TextButton(onClick = { selectedItem = null }) { Text("Close") }
                }
            },
        )
    }

    confirmRemove?.let { item ->
        AlertDialog(
            onDismissRequest = { confirmRemove = null },
            title = { Text("Remove “${item.title}”?") },
            text = { Text("This removes the scheduled job from Hermes.") },
            confirmButton = {
                TextButton(onClick = {
                    if (mutating) return@TextButton
                    val target = item
                    confirmRemove = null
                    mutating = true
                    scope.launch {
                        try {
                            val params = mutableMapOf("action" to jsonString("remove"), "job_id" to jsonString(target.jobId.orEmpty()))
                            target.scopedProfile?.let { params["profile"] = jsonString(it) }
                            client.automationCron(params)
                            load()
                        } catch (e: Exception) {
                            error = "Couldn’t remove job — ${BridgeFailure.friendly(e, client.host)}"
                        } finally {
                            mutating = false
                        }
                    }
                }) { Text("Remove", color = MaterialTheme.colorScheme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmRemove = null }) { Text("Cancel") } },
        )
    }

    if (showNewJob) {
        var name by remember { mutableStateOf("") }
        var schedule by remember { mutableStateOf("0 9 * * *") }
        var deliver by remember { mutableStateOf("local") }
        var prompt by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showNewJob = false },
            title = { Text("New scheduled job") },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(value = name, onValueChange = { name = it }, label = { Text("Name (optional)") }, singleLine = true)
                    OutlinedTextField(value = schedule, onValueChange = { schedule = it }, label = { Text("Schedule (e.g. 0 9 * * *)") }, singleLine = true)
                    OutlinedTextField(value = deliver, onValueChange = { deliver = it }, label = { Text("Deliver (local or inbox)") }, singleLine = true)
                    OutlinedTextField(value = prompt, onValueChange = { prompt = it }, label = { Text("Prompt") })
                }
            },
            confirmButton = {
                TextButton(onClick = {
                    if (schedule.isBlank() || prompt.isBlank()) return@TextButton
                    showNewJob = false
                    scope.launch {
                        try {
                            val params = mutableMapOf(
                                "action" to jsonString("add"),
                                "schedule" to jsonString(schedule.trim()),
                                "prompt" to jsonString(prompt.trim()),
                            )
                            if (name.isNotBlank()) params["name"] = jsonString(name.trim())
                            if (deliver.isNotBlank()) params["deliver"] = jsonString(deliver.trim())
                            client.automationCron(params)
                            load()
                        } catch (e: Exception) {
                            error = "Couldn’t create job — ${BridgeFailure.friendly(e, client.host)}"
                        }
                    }
                }) { Text("Create") }
            },
            dismissButton = { TextButton(onClick = { showNewJob = false }) { Text("Cancel") } },
        )
    }
}
