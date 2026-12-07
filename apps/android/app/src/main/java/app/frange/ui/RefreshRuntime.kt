package app.frange.ui

import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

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