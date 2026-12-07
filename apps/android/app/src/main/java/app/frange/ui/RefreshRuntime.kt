package app.frange.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlinx.coroutines.launch

/** Honest cache-cost copy shared by the refresh affordances. */
const val REFRESH_COST_COPY =
    "This costs one cache-breaking turn: the next reply re-reads the tools and prompt from scratch."

/** The chat's "Refresh runtime" flow: choose mcp/prompt/both, then confirm the
 *  gateway's MCP consent if it asks. The caller drives the actual calls. */
@Composable
fun RefreshRuntimeDialog(
    onDismiss: () -> Unit,
    run: (mode: String, onResult: (RefreshRuntimeStep) -> Unit) -> Unit,
    confirm: (mode: String, onResult: (RefreshRuntimeStep) -> Unit) -> Unit,
    onDone: (String) -> Unit,
) {
    var mode by remember { mutableStateOf("mcp") }
    var consentMessage by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    if (consentMessage != null) {
        AlertDialog(
            onDismissRequest = { consentMessage = null },
            containerColor = Theme.raised,
            title = { Text("Reload MCP for every chat?", color = Theme.textBright) },
            text = { Text("${consentMessage ?: "Reloading MCP refreshes every chat of this profile."} $REFRESH_COST_COPY", color = Theme.text, fontSize = 14.sp) },
            confirmButton = {
                TextButton(onClick = {
                    consentMessage = null
                    busy = true
                    confirm(mode) { step ->
                        busy = false
                        when (step) {
                            is RefreshRuntimeStep.Done -> onDone(step.summary)
                            is RefreshRuntimeStep.Failed -> error = step.message
                            is RefreshRuntimeStep.Consent -> consentMessage = step.message
                        }
                    }
                }) { Text("Reload", color = Theme.accent) }
            },
            dismissButton = { TextButton(onClick = { consentMessage = null }) { Text("Cancel", color = Theme.textDim) } },
        )
        return
    }

    AlertDialog(
        onDismissRequest = { if (!busy) onDismiss() },
        containerColor = Theme.raised,
        title = { Text("Refresh runtime", color = Theme.textBright) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                for ((value, label) in listOf("mcp" to "MCP tools", "prompt" to "System prompt", "both" to "Both")) {
                    InterfrangeAction(onClick = { mode = value }) {
                        Text(
                            (if (mode == value) "● " else "○ ") + label,
                            style = Theme.body.copy(fontSize = 15.sp),
                        )
                    }
                }
                Text(REFRESH_COST_COPY, style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
                error?.let { Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.error)) }
                if (busy) Text("Refreshing…", style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
            }
        },
        confirmButton = {
            TextButton(enabled = !busy, onClick = {
                busy = true
                error = null
                run(mode) { step ->
                    busy = false
                    when (step) {
                        is RefreshRuntimeStep.Done -> onDone(step.summary)
                        is RefreshRuntimeStep.Failed -> error = step.message
                        is RefreshRuntimeStep.Consent -> consentMessage = step.message
                    }
                }
            }) { Text("Refresh", color = Theme.accent) }
        },
        dismissButton = { TextButton(onClick = onDismiss, enabled = !busy) { Text("Cancel", color = Theme.textDim) } },
    )
}

sealed interface RefreshRuntimeStep {
    data class Done(val summary: String) : RefreshRuntimeStep
    data class Consent(val message: String?) : RefreshRuntimeStep
    data class Failed(val message: String) : RefreshRuntimeStep
}
/** Settings entry point: pick a chat, then run the refresh flow against it.
 *  Lives in Settings so the composer stays clean; per-chat slash /refresh covers in-chat needs. */
@Composable
fun RefreshRuntimeSheet(client: app.frange.bridge.BridgeClient, onDismiss: () -> Unit) {
    var threads by remember { mutableStateOf<List<app.frange.kit.ThreadRecord>?>(null) }
    var loadNote by remember { mutableStateOf("") }
    var picked by remember { mutableStateOf<app.frange.kit.ThreadRecord?>(null) }
    var doneNote by remember { mutableStateOf<String?>(null) }
    val scope = androidx.compose.runtime.rememberCoroutineScope()

    androidx.compose.runtime.LaunchedEffect(Unit) {
        try {
            val response = client.threads()
            threads = (response.threads ?: emptyList())
                .filter { it.agent == null }
                .sortedByDescending { it.updatedAt ?: 0.0 }
                .take(30)
            if (threads?.isEmpty() == true) loadNote = "No Hermes chats yet."
        } catch (e: Exception) {
            loadNote = "Couldn't load chats — ${app.frange.bridge.BridgeFailure.friendly(e, client.host)}"
        }
    }

    val current = picked
    if (current != null) {
        val id = current.threadId ?: return
        RefreshRuntimeDialog(
            onDismiss = { picked = null },
            run = { mode, onResult ->
                scope.launch { onResult(refreshStep(client, id, mode, confirm = false)) }
            },
            confirm = { mode, onResult ->
                scope.launch { onResult(refreshStep(client, id, mode, confirm = true)) }
            },
            onDone = { summary ->
                picked = null
                doneNote = summary
            },
        )
        return
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Theme.raised,
        title = { Text("Refresh runtime", color = Theme.textBright) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                doneNote?.let {
                    Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.accent))
                }
                Text("Pick a chat to refresh. $REFRESH_COST_COPY", style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
                when {
                    loadNote.isNotEmpty() -> Text(loadNote, style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                    threads == null -> Text("Loading…", style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                    else -> Column(
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                        modifier = Modifier.heightIn(max = 320.dp).verticalScroll(rememberScrollState()),
                    ) {
                        for (thread in threads.orEmpty()) {
                            InterfrangeAction(onClick = { picked = thread }) {
                                Text(
                                    thread.title ?: thread.threadId ?: "Untitled",
                                    style = Theme.body.copy(fontSize = 15.sp),
                                    maxLines = 1,
                                    overflow = androidx.compose.ui.text.style.TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Done", color = Theme.accent) } },
    )
}

private suspend fun refreshStep(client: app.frange.bridge.BridgeClient, threadId: String, mode: String, confirm: Boolean): RefreshRuntimeStep =
    try {
        val result = client.refreshRuntime(threadId, mode, confirm)
        when {
            result.consentRequired == true -> RefreshRuntimeStep.Consent(result.warnings?.firstOrNull())
            result.ok == true -> RefreshRuntimeStep.Done(result.summary ?: "Runtime refreshed — $REFRESH_COST_COPY")
            else -> RefreshRuntimeStep.Failed(result.summary ?: "The bridge did not refresh the runtime.")
        }
    } catch (e: Exception) {
        RefreshRuntimeStep.Failed(app.frange.bridge.BridgeFailure.friendly(e, client.host))
    }
