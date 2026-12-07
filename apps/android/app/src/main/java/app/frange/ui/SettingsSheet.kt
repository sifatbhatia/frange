@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.frange.ui

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import app.frange.bridge.BridgeClient
import app.frange.kit.jsonString
import app.frange.store.SettingsModel
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive

/** One scheduled job row as Hermes reports it. */
private class Job(
    val id: String,
    val name: String,
    val detail: String,
    val paused: Boolean,
)

/** Settings: connection, sounds, notifications, scheduled jobs and skills — what Hermes
 *  runs for you, on the phone. Jobs and skills load when the sheet opens. */
@Composable
fun SettingsSheet(
    client: BridgeClient,
    settings: SettingsModel,
    onDismiss: () -> Unit,
    disconnect: () -> Unit,
) {
    var connection by remember { mutableStateOf("Checking…") }
    var jobs by remember { mutableStateOf<List<Job>?>(null) }
    var jobsNote by remember { mutableStateOf("") }
    var skills by remember { mutableStateOf<List<Pair<String, List<String>>>?>(null) }
    var skillsNote by remember { mutableStateOf("") }
    var reloadTick by remember { mutableStateOf(0) }
    var showProviders by remember { mutableStateOf(false) }
    var showRefreshRuntime by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val attentionPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) settings.attentionNotifications = true
    }

    LaunchedEffect(Unit) {
        connection = withContext(Dispatchers.IO) {
            try {
                val health = client.health()
                if (health.ok == true) "Connected" else "Unreachable"
            } catch (e: Exception) {
                "Unreachable — ${e.message?.substringBefore('\n') ?: "offline"}"
            }
        }
    }

    LaunchedEffect(reloadTick) {
        withContext(Dispatchers.IO) {
            try {
                val result = client.rpcResult(
                    "cron.manage",
                    mapOf("action" to jsonString("list"), "include_disabled" to kotlinx.serialization.json.JsonPrimitive(true)),
                )
                val list = ((result as? JsonObject)?.get("jobs") as? JsonArray) ?: JsonArray(emptyList())
                list.mapNotNull { item ->
                    val job = item as? JsonObject ?: return@mapNotNull null
                    val id = job["job_id"]?.jsonPrimitive?.content ?: return@mapNotNull null
                    val name = job["name"]?.jsonPrimitive?.content ?: id
                    val paused = job["enabled"]?.jsonPrimitive?.content?.equals("false") == true ||
                        job["state"]?.jsonPrimitive?.content == "paused"
                    val next = job["next_run_at"]?.jsonPrimitive?.content?.let { raw ->
                        try {
                            ZonedDateTime.parse(raw).format(DateTimeFormatter.ofPattern("EEE HH:mm"))
                        } catch (_: Exception) { null }
                    }
                    val last = job["last_status"]?.jsonPrimitive?.content
                    val schedule = job["schedule"]?.jsonPrimitive?.content ?: ""
                    val detail = buildString {
                        append(schedule)
                        append("  ·  ")
                        append(if (paused) "paused" else "next ${next ?: "—"}")
                        if (!last.isNullOrEmpty()) append("  ·  last $last")
                    }
                    Job(id, name, detail, paused)
                }.also { jobs = it }
                jobsNote = ""
            } catch (e: Exception) {
                jobsNote = "Couldn't load jobs — ${e.message?.substringBefore('\n') ?: "offline"}"
            }
        }
    }

    LaunchedEffect(Unit) {
        withContext(Dispatchers.IO) {
            try {
                val result = client.rpcResult("skills.manage", mapOf("action" to jsonString("list")))
                val groups = (result as? JsonObject)?.get("skills") as? JsonObject
                skills = groups?.entries?.map { (group, names) ->
                    group to ((names as? JsonArray)?.mapNotNull { runCatching { it.jsonPrimitive.content }.getOrNull() } ?: emptyList())
                } ?: emptyList()
                skillsNote = ""
            } catch (e: Exception) {
                skillsNote = "Couldn't load skills — ${e.message?.substringBefore('\n') ?: "offline"}"
            }
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = Theme.canvas,
        contentColor = Theme.text,
    ) {
        Column(
            Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text("Settings", style = Theme.body.copy(fontWeight = FontWeight.SemiBold, color = Theme.textBright))
            Hairline()

            SectionLabel("CONNECTION")
            Text(
                "${client.host}  ·  $connection",
                style = Theme.body.copy(fontSize = 14.sp, color = if (connection == "Connected") Theme.textDim else Theme.error),
            )

            SectionLabel("PROVIDERS & MODELS")
            InterfrangeAction(onClick = { showProviders = true }) {
                Text("Providers, API keys, custom endpoints and fallback", style = Theme.body.copy(fontSize = 15.sp))
            }
            InterfrangeAction(onClick = { showRefreshRuntime = true }) {
                Text("Refresh a chat's tools and prompt", style = Theme.body.copy(fontSize = 15.sp))
            }

            SectionLabel("SOUNDS")
            SettingSwitch("Play sounds", settings.sounds) { settings.sounds = it }

            SectionLabel("NOTIFICATIONS")
            SettingSwitch("Run notifications", settings.notifications) { settings.notifications = it }
            SettingSwitch(
                "Attention notifications",
                settings.attentionNotifications,
                subtitle = "While the app process lives — no boot restart in v1.",
            ) { enabled ->
                val needsPermission = Build.VERSION.SDK_INT >= 33 &&
                    ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                if (enabled && needsPermission) {
                    attentionPermission.launch(Manifest.permission.POST_NOTIFICATIONS)
                } else {
                    settings.attentionNotifications = enabled
                }
            }

            val jobCount = jobs?.size
            SectionLabel(if (jobCount != null) "SCHEDULED JOBS  ·  $jobCount" else "SCHEDULED JOBS")
            when {
                jobsNote.isNotEmpty() -> Text(jobsNote, style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                jobs == null -> Text("Loading…", style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                jobs!!.isEmpty() -> Text(
                    "No scheduled jobs. Ask Hermes to schedule one.",
                    style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim),
                )
                else -> Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (job in jobs!!) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(
                                    job.name,
                                    style = Theme.body.copy(fontSize = 15.sp, color = if (job.paused) Theme.textDim else Theme.text),
                                    maxLines = 1,
                                )
                                Text(job.detail, style = Theme.monoLabel, maxLines = 1)
                            }
                            InterfrangeAction(onClick = {
                                scope.launch {
                                    withContext(Dispatchers.IO) {
                                        try {
                                            client.rpcResult(
                                                "cron.manage",
                                                mapOf(
                                                    "action" to jsonString(if (job.paused) "resume" else "pause"),
                                                    "name" to jsonString(job.id),
                                                ),
                                            )
                                        } catch (_: Exception) { /* the list reloads either way */ }
                                    }
                                    reloadTick++
                                }
                            }) {
                                Text(if (job.paused) "resume" else "pause", style = Theme.body.copy(fontSize = 14.sp))
                            }
                        }
                    }
                }
            }

            val skillCount = skills?.sumOf { it.second.size }
            SectionLabel(if (skillCount != null) "SKILLS  ·  $skillCount" else "SKILLS")
            when {
                skillsNote.isNotEmpty() -> Text(skillsNote, style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                skills == null -> Text("Loading…", style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                skills!!.isEmpty() -> Text("No skills installed.", style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    for ((group, names) in skills!!) {
                        Text(group, style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
                        Text(names.joinToString("  ·  "), style = Theme.monoLabel)
                    }
                }
            }
            Text(
                "Ask Hermes to install or remove skills, change memory, or edit schedules — it takes effect everywhere.",
                style = Theme.body.copy(fontSize = 13.sp, color = Theme.textFaint),
            )

            Hairline()
            InterfrangeAction(onClick = {
                onDismiss()
                disconnect()
            }, tint = Theme.error) {
                Text("Disconnect bridge", style = Theme.body)
            }
        }
    }
    if (showProviders) {
        ProvidersSheet(client = client, onDismiss = { showProviders = false })
    }
    if (showRefreshRuntime) {
        RefreshRuntimeSheet(client = client, onDismiss = { showRefreshRuntime = false })
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(text, style = Theme.monoLabel.copy(color = Theme.textFaint), modifier = Modifier.padding(top = 6.dp))
}

@Composable
private fun SettingSwitch(label: String, checked: Boolean, subtitle: String? = null, onChange: (Boolean) -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
        Column(Modifier.weight(1f)) {
            Text(label, style = Theme.body)
            if (subtitle != null) {
                Text(subtitle, style = Theme.body.copy(fontSize = 13.sp, color = Theme.textFaint), maxLines = 1)
            }
        }
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            colors = SwitchDefaults.colors(
                checkedTrackColor = Theme.accent,
                checkedThumbColor = Theme.canvas,
                uncheckedTrackColor = Theme.raised,
                uncheckedThumbColor = Theme.textDim,
                uncheckedBorderColor = Theme.border,
            ),
        )
    }
}
