package app.frange.ui.exp

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Icon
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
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
import app.frange.mobile.R
import app.frange.ui.InterfrangeAction
import app.frange.ui.InterfrangeField
import app.frange.ui.Theme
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
 * Automation inside the experimental shell. The logic mirrors AutomationScreen, but the
 * presentation drops the second app bar and uses the shell's quiet controls instead of
 * default Material checkbox/chip chrome.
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

    Column(Modifier.fillMaxSize().padding(horizontal = 20.dp)) {
        Row(
            Modifier.fillMaxWidth().padding(top = 14.dp, bottom = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                "Automation",
                style = Theme.body.copy(fontSize = 17.sp, fontWeight = FontWeight.Light, color = Theme.textBright),
                modifier = Modifier.weight(1f),
            )
            InterfrangeAction(onClick = { showNewJob = true }, tint = Theme.text) {
                Text("+ New job", style = Theme.body.copy(fontSize = 13.sp, color = Theme.text))
            }
            InterfrangeAction(onClick = { scope.launch { load() } }, tint = Theme.textDim) {
                Text("Refresh", style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
            }
        }

        Text(
            sourceSummary,
            style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint),
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        error?.let {
            Text(
                it,
                style = Theme.body.copy(fontSize = 13.sp, color = Theme.error),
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
                ExpFilterChip(
                    label = label,
                    active = selectedGroup == key,
                    onClick = { selectedGroup = key },
                )
            }
        }

        ExpCheckRow(
            checked = includeArchived,
            label = "Show archived",
            onChange = { includeArchived = it },
            modifier = Modifier.padding(top = 10.dp, bottom = 8.dp),
        )

        ExpHairline()

        if (!loading && filtered.isEmpty()) {
            Text(
                "No automation items in this view.",
                style = Theme.monoLabel.copy(color = Theme.textFaint),
                modifier = Modifier.padding(vertical = 22.dp),
            )
        } else {
            LazyColumn(
                Modifier.weight(1f).padding(top = 8.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                items(filtered, key = { it.id }) { item ->
                    ExpAutomationRow(
                        item = item,
                        onClick = { selectedItem = item },
                        onToggle = {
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
                    )
                }
            }
        }
    }

    selectedItem?.let { item ->
        AlertDialog(
            onDismissRequest = { selectedItem = null },
            containerColor = Theme.expRow,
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
                        val detail = selectedDetail
                        if (detail != null) {
                            if (detail.base.parentIds.isNotEmpty()) Text("Parents: ${detail.base.parentIds.joinToString(", ")}", style = Theme.monoLabel)
                            if (detail.base.childIds.isNotEmpty()) Text("Children: ${detail.base.childIds.joinToString(", ")}", style = Theme.monoLabel)
                            detail.body?.let { Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.text)) }
                            detail.result?.let { Text("Result: $it", style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim)) }
                            for (run in detail.runs) {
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
            containerColor = Theme.expRow,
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
            containerColor = Theme.expRow,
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

@Composable
private fun ExpFilterChip(label: String, active: Boolean, onClick: () -> Unit) {
    val hairline = with(LocalDensity.current) { (1f / density).dp }
    Box(
        Modifier
            .clip(CircleShape)
            .background(if (active) Theme.expPill else Color.Transparent)
            .border(hairline, if (active) Theme.expGlassBorder else Color.Transparent, CircleShape)
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onClick,
            )
            .padding(horizontal = 11.dp, vertical = 6.dp),
    ) {
        Text(
            label,
            style = Theme.monoLabel.copy(fontSize = 11.sp, color = if (active) Theme.textBright else Theme.textDim),
            maxLines = 1,
        )
    }
}

@Composable
private fun ExpCheckRow(checked: Boolean, label: String, onChange: (Boolean) -> Unit, modifier: Modifier = Modifier) {
    val hairline = with(LocalDensity.current) { (1f / density).dp }
    Row(
        modifier
            .clip(RoundedCornerShape(6.dp))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = { onChange(!checked) },
            )
            .padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(9.dp),
    ) {
        Box(
            Modifier
                .size(18.dp)
                .clip(RoundedCornerShape(5.dp))
                .background(if (checked) Theme.expPill else Color.Transparent)
                .border(hairline, Theme.borderStrong, RoundedCornerShape(5.dp)),
            contentAlignment = Alignment.Center,
        ) {
            if (checked) {
                Icon(
                    painterResource(R.drawable.ic_check),
                    contentDescription = null,
                    tint = Theme.accent,
                    modifier = Modifier.size(13.dp),
                )
            }
        }
        Text(
            label,
            style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim),
            modifier = Modifier.semantics { contentDescription = label },
        )
    }
}

@Composable
private fun ExpAutomationRow(item: AutomationItem, onClick: () -> Unit, onToggle: () -> Unit) {
    val hairline = with(LocalDensity.current) { (1f / density).dp }
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(Theme.expRow)
            .border(hairline, Theme.expCardBorder, RoundedCornerShape(14.dp))
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onClick,
            )
            .padding(horizontal = 14.dp, vertical = 13.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                "${item.sourceBadge}  ·  ${item.statusBadge}",
                style = Theme.monoLabel.copy(fontSize = 11.sp, color = if (item.needsAttention) Theme.accent else Theme.textFaint),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                item.title,
                style = Theme.body.copy(fontSize = 14.sp, color = Theme.textBright),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                item.subtitle,
                style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textDim),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (item.isCron && item.jobId != null) {
            InterfrangeAction(onClick = onToggle, tint = Theme.text) {
                Text(item.toggleLabel, style = Theme.body.copy(fontSize = 12.sp, color = Theme.text))
            }
        }
    }
}

@Composable
private fun ExpHairline() {
    val thickness = with(LocalDensity.current) { (1f / density).dp }
    Box(Modifier.fillMaxWidth().height(thickness).background(Theme.expCardBorder))
}
