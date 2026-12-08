@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.frange.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ModalBottomSheet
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
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.bridge.BridgeClient
import app.frange.kit.CustomProvider
import app.frange.kit.FallbackProvider
import app.frange.kit.ModelNames
import app.frange.kit.ModelProvider
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Providers & Models: inventory, key save, custom endpoints, fallback chain and
 *  the profile default. Keys go straight to the gateway; nothing is kept here. */
@Composable
fun ProvidersSheet(client: BridgeClient, onDismiss: () -> Unit) {
    var providers by remember { mutableStateOf<List<ModelProvider>>(emptyList()) }
    var custom by remember { mutableStateOf<List<CustomProvider>>(emptyList()) }
    var fallback by remember { mutableStateOf<List<FallbackProvider>>(emptyList()) }
    var defaultModel by remember { mutableStateOf<String?>(null) }
    var defaultProvider by remember { mutableStateOf<String?>(null) }
    var status by remember { mutableStateOf("Loading…") }
    var tick by remember { mutableStateOf(0) }
    var editing by remember { mutableStateOf<ModelProvider?>(null) }
    var addingProvider by remember { mutableStateOf(false) }
    var editingCustom by remember { mutableStateOf<CustomProvider?>(null) }
    var addingCustom by remember { mutableStateOf(false) }
    var addingFallback by remember { mutableStateOf(false) }
    var pickingDefault by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    LaunchedEffect(tick) {
        status = "Loading…"
        withContext(Dispatchers.IO) {
            try {
                val inv = client.providers(refresh = tick > 0)
                providers = inv.providers.orEmpty()
                defaultModel = inv.model
                defaultProvider = inv.provider
                custom = client.customProviders().providers.orEmpty()
                fallback = client.fallbackProviders().providers.orEmpty()
                status = ""
            } catch (e: Exception) {
                status = "Couldn't load providers — ${e.message?.substringBefore('\n') ?: "offline"}"
            }
        }
    }

    fun reload() { tick++ }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        containerColor = Theme.canvas,
        contentColor = Theme.text,
    ) {
        Column(
            Modifier.verticalScroll(rememberScrollState()).padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Providers & Models", style = Theme.body.copy(fontWeight = FontWeight.SemiBold, color = Theme.textBright))
            Text(
                "Keys go straight to Hermes on this PC. Custom endpoints and the fallback chain are written to your Hermes config.",
                style = Theme.body.copy(fontSize = 13.sp, color = Theme.textFaint),
            )
            if (status.isNotEmpty()) Text(status, style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
            Hairline()

            SectionLabel("PROVIDERS")
            // The main list is YOUR providers — connected, or ones you configured.
            // The full catalog of unconfigured providers lives behind "Add provider";
            // otherwise the list is a wall of "0 models · paste KEY" rows and the
            // providers you actually use are buried in the noise.
            val mine = providers
                .filter { it.authenticated == true || it.isUserDefined == true }
                .sortedBy { (it.name ?: it.slug ?: "").lowercase() }
            if (mine.isEmpty() && status.isEmpty()) {
                Text(
                    "No providers connected yet. Add one below — the key goes straight to Hermes on this PC.",
                    style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim),
                )
            }
            for (provider in mine) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Text(provider.name ?: provider.slug ?: "Provider", style = Theme.body.copy(fontSize = 15.sp, color = Theme.text))
                            if (provider.isDefault == true) {
                                Text("  ★", style = Theme.body.copy(fontSize = 13.sp, color = Theme.accent))
                            }
                        }
                        val detail = buildString {
                            append(if (provider.authenticated == true) "connected" else "not connected")
                            append("  ·  ")
                            append(provider.modelCount ?: provider.models?.size ?: 0)
                            append(" models")
                            if (provider.authenticated != true && !provider.warning.isNullOrBlank()) {
                                append("  ·  ")
                                append(provider.warning)
                            }
                        }
                        Text(detail, style = Theme.monoLabel, maxLines = 2)
                    }
                    InterfrangeAction(onClick = { editing = provider }) {
                        Text("Edit", style = Theme.body.copy(fontSize = 14.sp))
                    }
                }
            }
            InterfrangeAction(onClick = { addingProvider = true }) {
                Text("Add provider", style = Theme.body.copy(fontSize = 14.sp))
            }
            InterfrangeAction(onClick = { reload() }) {
                Text("Refresh providers", style = Theme.body.copy(fontSize = 14.sp))
            }

            Hairline()
            SectionLabel("DEFAULT MODEL")
            Text(
                defaultModel?.let { model ->
                    val provider = defaultProvider?.takeIf { it.isNotBlank() }
                    if (provider == null) ModelNames.pretty(model) else "${ModelNames.pretty(model)}  ·  $provider"
                } ?: "No default model set.",
                style = Theme.body.copy(fontSize = 15.sp),
            )
            InterfrangeAction(onClick = { pickingDefault = true }) {
                Text("Choose default model", style = Theme.body.copy(fontSize = 14.sp))
            }
            Text(
                "New chats use the default. Existing chats keep their model.",
                style = Theme.body.copy(fontSize = 13.sp, color = Theme.textFaint),
            )

            Hairline()
            SectionLabel("CUSTOM ENDPOINTS")
            if (custom.isEmpty()) {
                Text("No custom endpoints.", style = Theme.body.copy(fontSize = 14.sp, color = Theme.textDim))
            }
            for (endpoint in custom) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(endpoint.name, style = Theme.body.copy(fontSize = 15.sp))
                        Text(
                            endpoint.baseUrl + (endpoint.keyEnv?.takeIf { it.isNotBlank() }?.let { "  ·  $it" } ?: ""),
                            style = Theme.monoLabel,
                            maxLines = 2,
                        )
                    }
                    InterfrangeAction(onClick = { editingCustom = endpoint }) {
                        Text("Edit", style = Theme.body.copy(fontSize = 14.sp))
                    }
                    InterfrangeAction(onClick = {
                        scope.launch {
                            withContext(Dispatchers.IO) {
                                runCatching { client.saveCustomProvider(endpoint.name, "", null, endpoint.name, remove = true) }
                            }
                            reload()
                        }
                    }, tint = Theme.error) {
                        Text("Remove", style = Theme.body.copy(fontSize = 14.sp))
                    }
                }
            }
            InterfrangeAction(onClick = { addingCustom = true }) {
                Text("Add custom endpoint", style = Theme.body.copy(fontSize = 14.sp))
            }

            Hairline()
            SectionLabel("FALLBACK CHAIN")
            Text(
                "Tried in order when the main model fails. An entry needs both a provider and a model.",
                style = Theme.body.copy(fontSize = 13.sp, color = Theme.textFaint),
            )
            for ((index, entry) in fallback.withIndex()) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text("${index + 1}. ${ModelNames.pretty(entry.model)}", style = Theme.body.copy(fontSize = 15.sp))
                        Text(
                            entry.provider + (entry.keyEnv?.takeIf { it.isNotBlank() }?.let { "  ·  $it" } ?: ""),
                            style = Theme.monoLabel,
                        )
                    }
                    InterfrangeAction(onClick = {
                        if (index > 0) {
                            val next = fallback.toMutableList()
                            next.add(index - 1, next.removeAt(index))
                            fallback = next
                        }
                    }, enabled = index > 0) { Text("↑", style = Theme.body.copy(fontSize = 15.sp)) }
                    InterfrangeAction(onClick = {
                        if (index < fallback.lastIndex) {
                            val next = fallback.toMutableList()
                            next.add(index + 1, next.removeAt(index))
                            fallback = next
                        }
                    }, enabled = index < fallback.lastIndex) { Text("↓", style = Theme.body.copy(fontSize = 15.sp)) }
                    InterfrangeAction(onClick = { fallback = fallback.filterIndexed { i, _ -> i != index } }, tint = Theme.error) {
                        Text("Remove", style = Theme.body.copy(fontSize = 14.sp))
                    }
                }
            }
            Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
                InterfrangeAction(onClick = { addingFallback = true }) {
                    Text("Add fallback", style = Theme.body.copy(fontSize = 14.sp))
                }
                InterfrangeAction(onClick = {
                    scope.launch {
                        try {
                            withContext(Dispatchers.IO) { client.saveFallbackProviders(fallback) }
                            reload()
                        } catch (e: Exception) {
                            status = "Couldn't save fallback chain — ${e.message?.substringBefore('\n')}"
                        }
                    }
                }) {
                    Text("Save order", style = Theme.body.copy(fontSize = 14.sp))
                }
            }
        }
    }

    if (addingProvider) {
        ProviderPickerDialog(
            providers = providers.filter { it.authenticated != true },
            onDismiss = { addingProvider = false },
            onPick = { addingProvider = false; editing = it },
        )
    }
    editing?.let { provider ->
        ProviderEditDialog(
            provider = provider,
            onDismiss = { editing = null },
            onSave = { key ->
                scope.launch {
                    try {
                        val slug = provider.slug ?: return@launch
                        withContext(Dispatchers.IO) { client.saveProviderKey(slug, key) }
                        editing = null
                        reload()
                    } catch (e: Exception) {
                        status = "Couldn't save the key — ${e.message?.substringBefore('\n')}"
                    }
                }
            },
            onDisconnect = {
                scope.launch {
                    try {
                        val slug = provider.slug ?: return@launch
                        withContext(Dispatchers.IO) { client.disconnectProvider(slug) }
                        editing = null
                        reload()
                    } catch (e: Exception) {
                        status = "Couldn't disconnect — ${e.message?.substringBefore('\n')}"
                    }
                }
            },
        )
    }
    if (addingCustom || editingCustom != null) {
        CustomEndpointDialog(
            existing = editingCustom,
            onDismiss = { addingCustom = false; editingCustom = null },
            onSave = { url, apiKey ->
                scope.launch {
                    try {
                        withContext(Dispatchers.IO) {
                            client.saveCustomProvider(
                                name = editingCustom?.name ?: "",
                                baseUrl = url,
                                originalName = editingCustom?.name,
                                apiKey = apiKey,
                            )
                        }
                        addingCustom = false
                        editingCustom = null
                        reload()
                    } catch (e: Exception) {
                        status = "Couldn't save the endpoint — ${e.message?.substringBefore('\n')}"
                    }
                }
            },
        )
    }
    if (addingFallback) {
        FallbackDialog(
            providers = providers,
            onDismiss = { addingFallback = false },
            onAdd = { entry ->
                fallback = fallback + entry
                addingFallback = false
            },
        )
    }
    if (pickingDefault) {
        DefaultModelDialog(
            providers = providers,
            onDismiss = { pickingDefault = false },
            onPick = { model, provider ->
                scope.launch {
                    try {
                        withContext(Dispatchers.IO) { client.setDefaultModel(model, provider) }
                        pickingDefault = false
                        reload()
                    } catch (e: Exception) {
                        status = "Couldn't set the default — ${e.message?.substringBefore('\n')}"
                    }
                }
            },
        )
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(text, style = Theme.monoLabel.copy(color = Theme.textFaint), modifier = Modifier.padding(top = 6.dp))
}

@Composable
private fun ProviderPickerDialog(providers: List<ModelProvider>, onDismiss: () -> Unit, onPick: (ModelProvider) -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Theme.raised,
        title = { Text("Add provider", color = Theme.textBright) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (provider in providers) {
                    InterfrangeAction(onClick = { onPick(provider) }) {
                        Column {
                            Text(provider.name ?: provider.slug ?: "Provider", style = Theme.body.copy(fontSize = 15.sp))
                            Text(
                                when {
                                    provider.authenticated == true -> "connected"
                                    provider.authType == "api_key" -> "paste a key"
                                    else -> "sign in on the PC"
                                },
                                style = Theme.monoLabel,
                            )
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close", color = Theme.textDim) } },
    )
}

@Composable
private fun ProviderEditDialog(
    provider: ModelProvider,
    onDismiss: () -> Unit,
    onSave: (String) -> Unit,
    onDisconnect: () -> Unit,
) {
    var key by remember { mutableStateOf("") }
    val apiKey = provider.authType == null || provider.authType == "api_key"
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Theme.raised,
        title = { Text(provider.name ?: provider.slug ?: "Provider", color = Theme.textBright) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    if (apiKey) "The key is saved to your Hermes profile and never stored by Interfrange."
                    else "This provider uses OAuth. Run `hermes model` on the PC to sign in, then refresh.",
                    style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim),
                )
                if (apiKey) {
                    InterfrangeField(
                        value = key,
                        onValueChange = { key = it },
                        placeholder = provider.keyEnv ?: "API key",
                        singleLine = true,
                    )
                }
            }
        },
        confirmButton = {
            TextButton(onClick = { if (!apiKey || key.isNotBlank()) onSave(key.trim()) }) {
                Text(if (apiKey) "Save key" else "Done", color = Theme.accent)
            }
        },
        dismissButton = {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (provider.authenticated == true) {
                    TextButton(onClick = onDisconnect) { Text("Disconnect", color = Theme.error) }
                }
                TextButton(onClick = onDismiss) { Text("Close", color = Theme.textDim) }
            }
        },
    )
}

@Composable
private fun CustomEndpointDialog(existing: CustomProvider?, onDismiss: () -> Unit, onSave: (String, String?) -> Unit) {
    var url by remember { mutableStateOf(existing?.baseUrl ?: "") }
    var apiKey by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Theme.raised,
        title = { Text(if (existing == null) "Add custom provider" else "Edit ${existing.name}", color = Theme.textBright) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("API base URL", style = Theme.monoLabel)
                InterfrangeField(value = url, onValueChange = { url = it }, placeholder = "https://api.example.com/v1")
                Text("API key", style = Theme.monoLabel)
                InterfrangeField(
                    value = apiKey,
                    onValueChange = { apiKey = it },
                    placeholder = if (existing == null) "API key (optional)" else "New API key (leave blank to keep)",
                    singleLine = true,
                )
                Text(
                    "Name, env var, and models are configured automatically.",
                    style = Theme.body.copy(fontSize = 12.sp, color = Theme.textFaint),
                )
            }
        },
        confirmButton = {
            TextButton(onClick = { if (url.isNotBlank()) onSave(url.trim(), apiKey.trim().ifBlank { null }) }) {
                Text("Save", color = Theme.accent)
            }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = Theme.textDim) } },
    )
}

@Composable
private fun FallbackDialog(providers: List<ModelProvider>, onDismiss: () -> Unit, onAdd: (FallbackProvider) -> Unit) {
    var providerIndex by remember { mutableStateOf(0) }
    var modelIndex by remember { mutableStateOf(0) }
    val provider = providers.getOrNull(providerIndex)
    val models = provider?.models.orEmpty()
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Theme.raised,
        title = { Text("Add fallback", color = Theme.textBright) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("Provider", style = Theme.monoLabel)
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    for ((index, option) in providers.withIndex()) {
                        InterfrangeAction(onClick = { providerIndex = index; modelIndex = 0 }) {
                            Text(
                                (if (index == providerIndex) "● " else "○ ") + (option.name ?: option.slug ?: "Provider"),
                                style = Theme.body.copy(fontSize = 14.sp),
                            )
                        }
                    }
                }
                Text("Model", style = Theme.monoLabel)
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    for ((index, option) in models.withIndex()) {
                        InterfrangeAction(onClick = { modelIndex = index }) {
                            Text(
                                (if (index == modelIndex) "● " else "○ ") + (provider?.names?.get(option) ?: ModelNames.pretty(option)),
                                style = Theme.body.copy(fontSize = 14.sp),
                            )
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = {
                val slug = provider?.slug
                val model = models.getOrNull(modelIndex)
                if (slug != null && model != null) onAdd(FallbackProvider(slug, model))
            }) { Text("Add", color = Theme.accent) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = Theme.textDim) } },
    )
}

@Composable
private fun DefaultModelDialog(providers: List<ModelProvider>, onDismiss: () -> Unit, onPick: (String, String) -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Theme.raised,
        title = { Text("Default model", color = Theme.textBright) },
        text = {
            Column(Modifier.verticalScroll(rememberScrollState()), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                for (provider in providers) {
                    val slug = provider.slug ?: continue
                    val models = provider.models.orEmpty()
                    if (models.isEmpty()) continue
                    Text(provider.name ?: slug, style = Theme.monoLabel, modifier = Modifier.padding(top = 8.dp))
                    for (model in models) {
                        InterfrangeAction(onClick = { onPick(model, slug) }) {
                            Text(
                                provider.names?.get(model) ?: ModelNames.pretty(model),
                                style = Theme.body.copy(fontSize = 15.sp),
                            )
                        }
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Close", color = Theme.textDim) } },
    )
}