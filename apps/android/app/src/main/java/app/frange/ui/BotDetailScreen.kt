package app.frange.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.Text
import androidx.compose.ui.graphics.SolidColor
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
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.kit.BotDetailParser
import app.frange.kit.BotPresenceState
import app.frange.kit.ModelChoice
import app.frange.kit.ModelNames
import app.frange.kit.ReasoningEffort
import app.frange.store.BotDetailModel
import kotlinx.coroutines.launch

fun presenceColor(state: BotPresenceState): Color = when (state) {
    BotPresenceState.Working -> Color(0xFF84C48B)
    BotPresenceState.NeedsAnswer -> Color(0xFFE0B462)
    BotPresenceState.Idle -> Color(0xFF7D7A72)
    BotPresenceState.Unknown -> Color(0xFF4A4843)
    BotPresenceState.None -> Color.Transparent
}

@Composable
fun BotDetailScreen(
    model: BotDetailModel,
    livePresence: BotPresenceState?,
    onBack: () -> Unit,
    onOpenDm: () -> Unit,
    embedded: Boolean = false,
) {
    val scope = rememberCoroutineScope()
    var skillsExpanded by remember { mutableStateOf(false) }
    var toolsetsExpanded by remember { mutableStateOf(false) }
    var mcpExpanded by remember { mutableStateOf(false) }
    var cronExpanded by remember { mutableStateOf(true) }
    var soulExpanded by remember { mutableStateOf(false) }
    var editorExpanded by remember { mutableStateOf(false) }
    var createExpanded by remember { mutableStateOf(false) }
    var modelSheet by remember { mutableStateOf(false) }

    val provenLivePresence = livePresence?.takeIf { it != BotPresenceState.Unknown && it != BotPresenceState.None }
    LaunchedEffect(model.profile, provenLivePresence) {
        model.load(refreshPresence = provenLivePresence == null)
    }
    LaunchedEffect(provenLivePresence) {
        if (provenLivePresence != null) model.presence = provenLivePresence
    }

    val effectivePresence = provenLivePresence ?: model.presence

    Column(
        Modifier
            .fillMaxSize()
            .background(Theme.canvas)
            .then(if (embedded) Modifier else Modifier.statusBarsPadding().navigationBarsPadding())
            .imePadding()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        InterfrangeAction(onClick = onBack) {
            Text("‹ back", style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
        }

        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (effectivePresence != BotPresenceState.Unknown && effectivePresence != BotPresenceState.None) {
                    Box(
                        Modifier
                            .size(10.dp)
                            .clip(CircleShape)
                            .background(presenceColor(effectivePresence))
                            .semantics { contentDescription = BotDetailParser.presenceLabel(effectivePresence) },
                    )
                }
                Text(
                    model.title,
                    style = Theme.body.copy(fontSize = 22.sp, fontWeight = FontWeight.SemiBold, color = Theme.textBright),
                )
            }
            Text("profile: ${model.profile}", style = Theme.monoLabel.copy(color = Theme.textFaint))
            Text(BotDetailParser.presenceLabel(effectivePresence), style = Theme.monoLabel.copy(color = Theme.textDim))
            if (model.description.isNotBlank()) {
                Text(model.description, style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
            }
            Text(model.modelText, style = Theme.monoLabel.copy(color = Theme.textFaint))
            Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                InterfrangeAction(onClick = onOpenDm, tint = Theme.accent) {
                    Text("Open DM", style = Theme.body.copy(fontSize = 14.sp, color = Theme.accent))
                }
                InterfrangeAction(onClick = { editorExpanded = !editorExpanded }) {
                    Text("Edit persona", style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                }
                InterfrangeAction(onClick = { createExpanded = !createExpanded }) {
                    Text("+ New friend", style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                }
            }
            model.error?.let { err ->
                Text(err, style = Theme.body.copy(fontSize = 13.sp, color = Theme.error))
            }
        }

        if (editorExpanded) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(6.dp))
                    .background(Theme.raised)
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("EDIT PERSONA, MODEL & FALLBACK", style = Theme.monoLabel.copy(color = Theme.textFaint))
                Text("MODEL", style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                Text(
                    listOfNotNull(
                        ModelNames.pretty(ModelChoice.baseId(model.editModel)).takeIf { model.editModel.isNotBlank() },
                        model.editModel.takeIf { ModelChoice.isContextVariant(it) }?.let { "extended context" },
                        model.editProvider.takeIf { it.isNotBlank() },
                        model.editReasoning.takeIf { it.isNotBlank() }?.let(ReasoningEffort::label),
                        model.editContextLength?.let { "${ModelChoice.budgetLabel(it)} cap" },
                    ).joinToString(" · ").ifBlank { "not set" },
                    style = Theme.body.copy(fontSize = 14.sp, color = Theme.text),
                )
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    InterfrangeAction(
                        onClick = {
                            modelSheet = true
                            scope.launch { model.loadProviders() }
                        },
                        tint = Theme.accent,
                    ) {
                        Text("Change model", style = Theme.body.copy(fontSize = 14.sp, color = Theme.accent))
                    }
                    if (model.editContextLength != null) {
                        InterfrangeAction(onClick = { model.editContextLength = null }, tint = Theme.textDim) {
                            Text("Clear context cap", style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
                        }
                    }
                }
                model.providersError?.let { Text(it, style = Theme.body.copy(fontSize = 12.sp, color = Theme.error)) }
                BotEditField("Provider (advanced)", model.editProvider) { model.editProvider = it }
                BotEditField("Model id (advanced)", model.editModel) { model.editModel = it }
                BotEditField("Fallback provider", model.editFallbackProvider) { model.editFallbackProvider = it }
                BotEditField("Fallback model", model.editFallbackModel) { model.editFallbackModel = it }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Checkbox(checked = model.editSeatable, onCheckedChange = { model.editSeatable = it })
                    Text("Seatable in groupchat rooms", style = Theme.body.copy(fontSize = 13.sp))
                }
                BotEditField("SOUL.md", model.editSoul, singleLine = false) { model.editSoul = it }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    InterfrangeAction(onClick = { scope.launch { model.saveConfig() } }, enabled = !model.savingConfig, tint = Theme.accent) {
                        Text(if (model.savingConfig) "Saving…" else "Save changes", style = Theme.body.copy(fontSize = 14.sp, color = Theme.accent))
                    }
                    model.configStatus?.let { Text(it, style = Theme.monoLabel.copy(color = Theme.accent)) }
                }
            }
        }

        if (createExpanded) {
            Column(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(6.dp))
                    .background(Theme.raised)
                    .padding(14.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                Text("CREATE NEW FRIEND / BOT", style = Theme.monoLabel.copy(color = Theme.textFaint))
                BotEditField("Handle (lowercase)", model.newBotName) { model.newBotName = it }
                BotEditField("Provider", model.newBotProvider) { model.newBotProvider = it }
                BotEditField("Model", model.newBotModel) { model.newBotModel = it }
                BotEditField("Fallback provider", model.newBotFallbackProvider) { model.newBotFallbackProvider = it }
                BotEditField("Fallback model", model.newBotFallbackModel) { model.newBotFallbackModel = it }
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Checkbox(checked = model.newBotSeatable, onCheckedChange = { model.newBotSeatable = it })
                    Text("Register as room-seatable", style = Theme.body.copy(fontSize = 13.sp))
                }
                BotEditField("Persona / SOUL.md", model.newBotSoul, singleLine = false) { model.newBotSoul = it }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    InterfrangeAction(onClick = { scope.launch { model.createBot() } }, enabled = !model.creatingBot && model.newBotName.isNotBlank(), tint = Theme.accent) {
                        Text(if (model.creatingBot) "Creating…" else "Create friend", style = Theme.body.copy(fontSize = 14.sp, color = Theme.accent))
                    }
                    model.createStatus?.let { Text(it, style = Theme.monoLabel.copy(color = Theme.accent)) }
                }
            }
        }

        CollapsibleSection(
            header = "SKILLS (${model.skills.size})",
            expanded = skillsExpanded,
            onToggle = { skillsExpanded = !skillsExpanded },
        ) {
            for (skill in model.skills) {
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(skill.name, style = Theme.monoLabel.copy(fontSize = 13.sp, color = Theme.text))
                    Text(skill.stateText, style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                }
            }
        }

        CollapsibleSection(
            header = "TOOLSETS (${model.toolsets.size})",
            expanded = toolsetsExpanded,
            onToggle = { toolsetsExpanded = !toolsetsExpanded },
        ) {
            for (ts in model.toolsets) {
                Column(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(ts.title, style = Theme.body.copy(fontSize = 13.sp, color = Theme.text))
                        Text(ts.detail, style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                    }
                    if (ts.hasDescription) {
                        Text(ts.description, style = Theme.body.copy(fontSize = 12.sp, color = Theme.textDim))
                    }
                }
            }
        }

        CollapsibleSection(
            header = "MCP SERVERS (${model.mcpServers.size})",
            expanded = mcpExpanded,
            onToggle = { mcpExpanded = !mcpExpanded },
        ) {
            for (mcp in model.mcpServers) {
                Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), horizontalArrangement = Arrangement.SpaceBetween) {
                    Text(mcp.name, style = Theme.monoLabel.copy(fontSize = 13.sp, color = Theme.text))
                    Text(mcp.detail, style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                }
            }
        }

        CollapsibleSection(
            header = "SCHEDULED JOBS (${model.cronJobs.size})",
            expanded = cronExpanded,
            onToggle = { cronExpanded = !cronExpanded },
        ) {
            Text(model.cronNote, style = Theme.body.copy(fontSize = 12.sp, color = Theme.textDim))
            for (job in model.cronJobs) {
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(job.title, style = Theme.body.copy(fontSize = 13.sp, color = Theme.text))
                        Text(job.detail, style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                    }
                    InterfrangeAction(onClick = { scope.launch { model.toggleCron(job) } }, tint = Theme.accent) {
                        Text(job.actionLabel, style = Theme.body.copy(fontSize = 12.sp, color = Theme.accent))
                    }
                }
            }
        }

        if (model.soul.isNotBlank()) {
            CollapsibleSection(
                header = "SOUL",
                expanded = soulExpanded,
                onToggle = { soulExpanded = !soulExpanded },
            ) {
                SelectionContainer {
                    Text(model.soul, style = Theme.monoLabel.copy(fontSize = 12.sp, color = Theme.textDim))
                }
            }
        }
    }

    // Writes this bot's profile, not the open chat: every future conversation with it starts here.
    if (modelSheet) {
        ModelOptionsSheet(
            title = "Model for ${model.title}",
            providers = model.botProviders,
            initialModel = model.editModel,
            initialProvider = model.editProvider,
            initialReasoning = model.editReasoning,
            initialCap = model.editContextLength,
            allowCaps = true,
            loading = model.loadingProviders,
            note = "Saved to this bot's profile — every chat with it runs on this.",
            error = model.providersError,
            onRefresh = { scope.launch { model.loadProviders(refresh = true) } },
            onDismiss = { modelSheet = false },
            onConfirm = { pick ->
                model.editModel = pick.model
                model.editProvider = pick.provider.orEmpty()
                model.editReasoning = pick.reasoning.orEmpty()
                model.editContextLength = (pick.context as? ModelChoice.ContextPick.Cap)?.tokens
                modelSheet = false
            },
        )
    }
}

@Composable
private fun BotEditField(
    label: String,
    value: String,
    singleLine: Boolean = true,
    onChange: (String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Text(label, style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
        BasicTextField(
            value = value,
            onValueChange = onChange,
            singleLine = singleLine,
            textStyle = Theme.monoLabel.copy(fontSize = 13.sp, color = Theme.text),
            cursorBrush = SolidColor(Theme.accent),
            modifier = Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(4.dp))
                .background(Theme.canvas)
                .padding(horizontal = 10.dp, vertical = 8.dp),
        )
    }
}

@Composable
private fun CollapsibleSection(
    header: String,
    expanded: Boolean,
    onToggle: () -> Unit,
    content: @Composable () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        InterfrangeAction(onClick = onToggle) {
            Text(
                "${if (expanded) "▾" else "▸"} $header",
                style = Theme.monoLabel.copy(fontSize = 12.sp, color = Theme.textFaint),
            )
        }
        if (expanded) {
            Column(Modifier.padding(start = 8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                content()
            }
        }
    }
}
