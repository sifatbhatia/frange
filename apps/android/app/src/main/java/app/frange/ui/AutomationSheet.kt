@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.frange.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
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

@Composable
fun AutomationScreen(
    client: BridgeClient,
    onBack: () -> Unit,
    embedded: Boolean = false,
) {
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

    Column(
        Modifier
            .fillMaxSize()
            .background(if (embedded) androidx.compose.ui.graphics.Color.Transparent else Theme.canvas)
            .then(if (embedded) Modifier else Modifier.statusBarsPadding()),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            if (!embedded) {
                InterfrangeAction(onClick = onBack) {
                    Text("‹ back", style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                }
            }
            Text("Automation", style = Theme.body.copy(fontSize = 16.sp, fontWeight = FontWeight.SemiBold, color = Theme.textBright), modifier = Modifier.weight(1f))
            InterfrangeAction(onClick = { showNewJob = true }, tint = Theme.accent) {
                Text("+ New job", style = Theme.body.copy(fontSize = 13.sp, color = Theme.accent))
            }
            InterfrangeAction(onClick = { scope.launch { load() } }) {
                Text("Refresh", style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
            }
        }
        Hairline()

        Column(Modifier.padding(horizontal = 16.dp, vertical = 10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(sourceSummary, style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
            error?.let { Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.error)) }
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((key, label) in AUTOMATION_GROUPS) {
                    val active = selectedGroup == key
                    InterfrangeAction(onClick = { selectedGroup = key }) {
                        Text(label, style = Theme.monoLabel.copy(color = if (active) Theme.accent else Theme.textDim))
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Checkbox(checked = includeArchived, onCheckedChange = { includeArchived = it })
                Text("Show archived", style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
            }
        }
        Hairline()

        if (!loading && filtered.isEmpty()) {
            Text(
                "No automation items in this view.",
                style = Theme.monoLabel.copy(color = Theme.textFaint),
                modifier = Modifier.padding(20.dp),
            )
        } else {
            LazyColumn(Modifier.weight(1f).padding(horizontal = 16.dp, vertical = 8.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                items(filtered, key = { it.id }) { item ->
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .background(Theme.raised)
                            .clickable { selectedItem = item }
                            .padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                            Text("${item.sourceBadge}  ·  ${item.statusBadge}", style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.accent))
                            Text(item.title, style = Theme.body.copy(fontSize = 14.sp, color = Theme.textBright), maxLines = 1, overflow = TextOverflow.Ellipsis)
                            Text(item.subtitle, style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textDim), maxLines = 2)
                        }
                        if (item.isCron && item.jobId != null) {
                            InterfrangeAction(
                                onClick = {
                                    if (!mutating) {
                                        mutating = true
                                        scope.launch {
                                            try {
                                                val params = mutableMapOf(
                                                    "action" to jsonString(if (item.enabled) "pause" else "resume"),
                                                    "job_id" to jsonString(item.jobId),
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
                                tint = Theme.accent,
                            ) {
                                Text(item.toggleLabel, style = Theme.body.copy(fontSize = 12.sp, color = Theme.accent))
                            }
                        }
                    }
                }
            }
        }
    }

    selectedItem?.let { item ->
        AlertDialog(
            onDismissRequest = { selectedItem = null },
            containerColor = Theme.raised,
            title = { Text(item.title, color = Theme.textBright) },
            text = {
                Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("${item.sourceBadge}  ·  ${item.statusBadge}", style = Theme.monoLabel.copy(color = Theme.textFaint))
                    if (item.isCron) {
                        Text(item.subtitle, style = Theme.monoLabel.copy(color = Theme.text))
                        item.promptPreview?.let {
                            Text("Prompt preview (read-only):", style = Theme.monoLabel.copy(color = Theme.textFaint))
                            Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
                        }
                        Text("Cron actions: pause, resume, remove.", style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                    } else {
                        val d = selectedDetail
                        if (d != null) {
                            if (d.base.parentIds.isNotEmpty()) Text("Parents: ${d.base.parentIds.joinToString(", ")}", style = Theme.monoLabel)
                            if (d.base.childIds.isNotEmpty()) Text("Children: ${d.base.childIds.joinToString(", ")}", style = Theme.monoLabel)
                            d.body?.let { Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.text)) }
                            d.result?.let { Text("Result: $it", style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim)) }
                            for (run in d.runs) {
                                Text("${run.header}: ${run.detail}", style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textDim))
                            }
                        } else {
                            Text("Loading task detail…", style = Theme.monoLabel.copy(color = Theme.textFaint))
                        }
                        Text("Local read-only kanban view.", style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                    }
                }
            },
            confirmButton = {
                if (item.isCron) {
                    TextButton(onClick = { if (!mutating) { confirmRemove = item; selectedItem = null } }) {
                        Text("Remove", color = Theme.error)
                    }
                } else {
                    TextButton(onClick = { selectedItem = null }) { Text("Close", color = Theme.accent) }
                }
            },
            dismissButton = {
                if (item.isCron) {
                    TextButton(onClick = { selectedItem = null }) { Text("Close", color = Theme.textDim) }
                }
            },
        )
    }

    confirmRemove?.let { item ->
        AlertDialog(
            onDismissRequest = { confirmRemove = null },
            containerColor = Theme.raised,
            title = { Text("Remove “${item.title}”?", color = Theme.textBright) },
            text = { Text("This removes the scheduled job from Hermes.", color = Theme.textDim) },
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
                }) { Text("Remove", color = Theme.error) }
            },
            dismissButton = { TextButton(onClick = { confirmRemove = null }) { Text("Cancel", color = Theme.textDim) } },
        )
    }

    if (showNewJob) {
        var name by remember { mutableStateOf("") }
        var schedule by remember { mutableStateOf("0 9 * * *") }
        var deliver by remember { mutableStateOf("local") }
        var prompt by remember { mutableStateOf("") }
        AlertDialog(
            onDismissRequest = { showNewJob = false },
            containerColor = Theme.raised,
            title = { Text("New scheduled job", color = Theme.textBright) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    InterfrangeField(value = name, onValueChange = { name = it }, placeholder = "Name (optional)", singleLine = true)
                    InterfrangeField(value = schedule, onValueChange = { schedule = it }, placeholder = "Schedule (e.g. 0 9 * * *)", singleLine = true)
                    InterfrangeField(value = deliver, onValueChange = { deliver = it }, placeholder = "Deliver (local or inbox)", singleLine = true)
                    InterfrangeField(value = prompt, onValueChange = { prompt = it }, placeholder = "Prompt")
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
                }) { Text("Create", color = Theme.accent) }
            },
            dismissButton = { TextButton(onClick = { showNewJob = false }) { Text("Cancel", color = Theme.textDim) } },
        )
    }
}
