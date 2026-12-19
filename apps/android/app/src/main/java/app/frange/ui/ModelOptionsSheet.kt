package app.frange.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.kit.ModelCapabilities
import app.frange.kit.ModelChoice
import app.frange.kit.ModelNames
import app.frange.kit.ModelProvider
import app.frange.kit.ReasoningEffort
import app.frange.mobile.R

/** What the sheet hands back: one model id, its provider, the level, and the context choice. */
data class ModelSelection(
    val model: String,
    val provider: String?,
    val reasoning: String?,
    val context: ModelChoice.ContextPick,
)

/**
 * The one model menu: models with their large-context siblings folded into a single row, the levels a
 * model actually accepts, and the context budget it should run at. Shared by the bot editor (writes
 * the profile) and the chat composer (writes the session) so both read the same way.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun ModelOptionsSheet(
    title: String,
    providers: List<ModelProvider>,
    initialModel: String?,
    initialProvider: String?,
    initialReasoning: String?,
    initialCap: Int?,
    allowCaps: Boolean,
    loading: Boolean = false,
    note: String? = null,
    error: String? = null,
    onRefresh: (() -> Unit)? = null,
    onDismiss: () -> Unit,
    onConfirm: (ModelSelection) -> Unit,
) {
    var search by remember { mutableStateOf("") }
    var modelId by remember { mutableStateOf(initialModel.orEmpty()) }
    var providerSlug by remember { mutableStateOf(initialProvider) }
    var reasoning by remember { mutableStateOf(initialReasoning.orEmpty()) }
    // Auto (standard or extended) versus a deliberate cap, kept as one choice so the two can never
    // both look selected.
    var contextPick by remember {
        mutableStateOf<ModelChoice.ContextPick>(
            initialCap?.let { ModelChoice.ContextPick.Cap(it) } ?: ModelChoice.ContextPick.Auto(extended = false),
        )
    }

    val provider = providers.firstOrNull { it.slug == providerSlug }
    val caps: ModelCapabilities? = ModelChoice.capabilities(provider?.capabilities, modelId)
    val window = ModelChoice.window(caps)
    val rows = provider?.let { ModelChoice.rows(it.models.orEmpty()) } ?: emptyList()
    val row = rows.firstOrNull { it.baseId == ModelChoice.baseId(modelId) }
    // The extended sibling carries the account's real budget (e.g. 872K), so it sets the ceiling.
    val extendedWindow = ModelChoice.window(
        row?.extendedId?.let { ModelChoice.capabilities(provider?.capabilities, it) },
    )
    val options = remember(rows.size, window, extendedWindow, allowCaps) {
        ModelChoice.contextOptions(
            hasExtended = row?.hasExtended == true,
            window = window,
            extendedWindow = extendedWindow,
        ).filter { allowCaps || it.pick is ModelChoice.ContextPick.Auto }
    }
    val levels = ReasoningEffort.choices(caps)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = Theme.canvas,
        contentColor = Theme.text,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(title, style = Theme.body.copy(fontWeight = FontWeight.SemiBold, color = Theme.textBright))
                if (loading) Text(" · loading…", style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                androidx.compose.foundation.layout.Box(Modifier.weight(1f))
                onRefresh?.let {
                    InterfrangeIconAction(icon = R.drawable.ic_refresh, label = "Refresh models", onClick = it, tint = Theme.textDim)
                }
                InterfrangeIconAction(icon = R.drawable.ic_close, label = "Close", onClick = onDismiss, tint = Theme.textDim)
            }

            error?.let { Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.error)) }
            note?.let { Text(it, style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint)) }

            // The model's own dials sit above the list: what you are running beats what you could run.
            if (modelId.isNotBlank()) {
                Text(ModelNames.pretty(ModelChoice.baseId(modelId)), style = Theme.body.copy(fontSize = 15.sp, color = Theme.textBright))
                if (caps?.reasoning == false) {
                    Text("This model has no thinking control.", style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                } else if (levels.isNotEmpty()) {
                    ChipRow(
                        label = "Thinking",
                        values = levels,
                        selected = reasoning.ifBlank { "default" },
                        display = { if (it == "default") "Default" else ReasoningEffort.label(it) },
                        onPick = { reasoning = if (it == "default") "" else it },
                    )
                }
                if (options.size > 1) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        Text("Context", style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint), modifier = Modifier.padding(end = 4.dp))
                        for (option in options) {
                            Chip(
                                text = option.detail?.let { "${option.label} · $it" } ?: option.label,
                                selected = option.pick == contextPick,
                                onClick = { contextPick = option.pick },
                            )
                        }
                    }
                    if (contextPick is ModelChoice.ContextPick.Cap) {
                        Text(
                            "Pinned window: Hermes compresses at this budget even when the model could take more.",
                            style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint),
                        )
                    }
                }
            }

            InterfrangeField(value = search, onValueChange = { search = it }, placeholder = "Search models")

            Column(
                Modifier
                    .fillMaxWidth()
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(top = 4.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                if (providers.isEmpty() && !loading) {
                    Text("No models available", style = Theme.body.copy(color = Theme.textDim))
                }
                for (p in providers) {
                    val labels = ModelNames.labels(p.models.orEmpty(), p.names.orEmpty())
                    val visible = ModelChoice.rows(p.models.orEmpty()).filter {
                        search.isEmpty() || it.baseId.contains(search, ignoreCase = true) ||
                            (labels[it.baseId] ?: it.baseId).contains(search, ignoreCase = true)
                    }
                    if (visible.isEmpty()) continue
                    Text(p.name ?: p.slug ?: "Provider", style = Theme.monoLabel, modifier = Modifier.padding(top = 10.dp, bottom = 4.dp))
                    for (choice in visible) {
                        val selected = ModelChoice.baseId(modelId) == choice.baseId && providerSlug == p.slug
                        val rowCaps = ModelChoice.capabilities(p.capabilities, choice.baseId)
                        val rowWindow = ModelChoice.window(rowCaps)
                        InterfrangeAction(
                            onClick = {
                                modelId = choice.baseId
                                providerSlug = p.slug
                                contextPick = ModelChoice.ContextPick.Auto(extended = false)
                                val allowed = ReasoningEffort.choices(rowCaps)
                                if (reasoning.isNotBlank() && reasoning !in allowed) reasoning = ""
                            },
                            tint = if (selected) Theme.textBright else Theme.accent,
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Text(
                                    (if (selected) "✓ " else "  ") + (labels[choice.baseId] ?: choice.baseId),
                                    style = Theme.body.copy(fontSize = 15.sp),
                                    modifier = Modifier.weight(1f, fill = false),
                                )
                                if (rowWindow != null) {
                                    Text(ModelChoice.budgetLabel(rowWindow) + " ctx", style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint))
                                }
                            }
                        }
                    }
                }
            }

            InterfrangeAction(
                onClick = {
                    val extended = (contextPick as? ModelChoice.ContextPick.Auto)?.extended == true
                    val effective = if (extended) row?.extendedId ?: row?.baseId ?: modelId else row?.baseId ?: modelId
                    onConfirm(
                        ModelSelection(
                            model = effective,
                            provider = providerSlug,
                            reasoning = reasoning.ifBlank { null },
                            context = contextPick,
                        ),
                    )
                },
                enabled = modelId.isNotBlank(),
                tint = Theme.accent,
            ) {
                Text("Use this model", style = Theme.body.copy(fontSize = 15.sp, color = Theme.accent))
            }
        }
    }
}

@Composable
private fun ChipRow(
    label: String,
    values: List<String>,
    selected: String,
    display: (String) -> String,
    onPick: (String) -> Unit,
) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(label, style = Theme.monoLabel.copy(fontSize = 11.sp, color = Theme.textFaint), modifier = Modifier.padding(end = 4.dp))
        for (value in values) {
            Chip(text = display(value), selected = value == selected, onClick = { onPick(value) })
        }
    }
}

@Composable
fun Chip(text: String, selected: Boolean, onClick: () -> Unit) {
    InterfrangeAction(onClick = onClick, tint = if (selected) Theme.textBright else Theme.textDim) {
        Text(
            (if (selected) "✓ " else "") + text,
            style = Theme.monoLabel.copy(fontSize = 12.sp, color = if (selected) Theme.textBright else Theme.textDim),
        )
    }
}