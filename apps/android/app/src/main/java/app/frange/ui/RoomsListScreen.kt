@file:OptIn(androidx.compose.material3.ExperimentalMaterial3Api::class)

package app.frange.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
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
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.frange.bridge.BridgeFailure
import app.frange.bridge.RoomsApi
import app.frange.kit.RoomMemberSpec
import app.frange.kit.RoomSummary
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * The rooms destination in the Android navigation idiom: a sidebar section beside Bots.
 * The section owns its small polling loop because room state changes independently of chats.
 */
@Composable
fun RoomsListSection(
    api: RoomsApi,
    activeRoomId: String?,
    onOpen: (RoomSummary) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var loaded by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var available by remember { mutableStateOf(true) }
    var rooms by remember { mutableStateOf<List<RoomSummary>>(emptyList()) }
    var seatableProfiles by remember { mutableStateOf<List<String>>(emptyList()) }
    var error by remember { mutableStateOf<String?>(null) }
    var refreshVersion by remember { mutableIntStateOf(0) }
    var creating by remember { mutableStateOf(false) }

    LaunchedEffect(api, refreshVersion) {
        loading = true
        try {
            val response = api.list(limit = 100)
            val directory = linkedMapOf<String, RoomSummary>()
            var page = response
            var offset = 0
            while (true) {
                check(!page.offlineFallback) { "Room list unavailable" }
                val entries = checkNotNull(page.rooms) { "Room list unavailable" }
                for (room in entries) {
                    if (room.stableId.isNotEmpty() && room.disbandedAt == null && room.state != "disbanded") {
                        directory[room.stableId] = room
                    }
                }
                val next = page.nextOffset ?: break
                check(next > offset && entries.isNotEmpty()) { "Incomplete room list" }
                offset = next
                page = api.list(limit = 100, offset = next)
            }
            available = response.available != false && response.driver != false
            rooms = directory.values.toList()
            seatableProfiles = response.seatableProfiles.orEmpty()
            error = null
            loaded = true
        } catch (exception: CancellationException) {
            throw exception
        } catch (exception: Exception) {
            error = BridgeFailure.friendly(exception, api.host)
            loaded = true
        } finally {
            loading = false
        }
    }

    val lifecycleOwner = LocalLifecycleOwner.current
    var foreground by remember { mutableStateOf(true) }
    androidx.compose.runtime.DisposableEffect(lifecycleOwner) {
        val observer = androidx.lifecycle.LifecycleEventObserver { _, event ->
            if (event == androidx.lifecycle.Lifecycle.Event.ON_RESUME) foreground = true
            if (event == androidx.lifecycle.Lifecycle.Event.ON_PAUSE) foreground = false
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose { lifecycleOwner.lifecycle.removeObserver(observer) }
    }
    LaunchedEffect(api, foreground) {
        while (foreground) {
            delay(15_000)
            if (!foreground) break
            refreshVersion += 1
        }
    }

    if (!loaded) return

    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp).padding(top = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Rooms", style = Theme.monoLabel.copy(color = Theme.textFaint), modifier = Modifier.weight(1f))
            InterfrangeAction(onClick = { refreshVersion += 1 }, enabled = !loading) {
                Text("Refresh", style = Theme.monoLabel)
            }
            InterfrangeAction(
                onClick = { creating = true },
                enabled = available && error == null && seatableProfiles.size >= 2,
            ) {
                Text("+ New room", style = Theme.monoLabel)
            }
        }
        when {
            loading && rooms.isEmpty() -> LoadingLabel("Loading rooms…", Modifier.padding(horizontal = 16.dp, vertical = 8.dp))
            rooms.isEmpty() && error == null -> Text(
                if (available) "No rooms yet" else "Room driver offline",
                style = Theme.body.copy(fontSize = 13.sp, color = Theme.textFaint),
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 8.dp),
            )
            else -> for (room in rooms) {
                RoomListRow(
                    room = room,
                    selected = room.stableId == activeRoomId,
                    onClick = { onOpen(room) },
                )
            }
        }
        error?.let {
            Text(
                it,
                style = Theme.body.copy(fontSize = 12.sp, color = Theme.error),
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 4.dp),
            )
        }
    }

    if (creating) {
        CreateRoomSheet(
            api = api,
            seatableProfiles = seatableProfiles,
            onDismiss = { creating = false },
            onCreated = { room ->
                creating = false
                refreshVersion += 1
                onOpen(room)
            },
        )
    }
}

@Composable
private fun RoomListRow(room: RoomSummary, selected: Boolean, onClick: () -> Unit) {
    val members = room.members.orEmpty()
    Row(
        Modifier
            .fillMaxWidth()
            .background(if (selected) Theme.raised else Color.Transparent)
            .clickablePlain(onClick)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val stateColor = when (room.state) {
            "running" -> Theme.accent
            "blocked" -> Theme.error
            "disbanded" -> Theme.borderStrong
            else -> Theme.textFaint
        }
        Box(
            Modifier
                .size(7.dp)
                .clip(CircleShape)
                .background(stateColor)
                .semantics { contentDescription = "Room ${room.state ?: "unknown"}" },
        )
        Column(Modifier.weight(1f).padding(start = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                "▦ ${room.name ?: "Untitled room"}",
                style = Theme.body.copy(fontSize = 14.sp, color = if (selected) Theme.textBright else Theme.text),
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                "${members.size} members · ${activityLabel(room.updatedAt)}",
                style = Theme.body.copy(fontSize = 12.sp, color = Theme.textFaint),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
            for (member in members.take(6)) {
                Box(
                    Modifier
                        .size(5.dp)
                        .clip(CircleShape)
                        .background(RoomColors.member(member.colorIndex)),
                )
            }
        }
    }
}

private fun Modifier.clickablePlain(onClick: () -> Unit): Modifier =
    this.then(
        Modifier.clickable(
            interactionSource = androidx.compose.foundation.interaction.MutableInteractionSource(),
            indication = null,
            onClick = onClick,
        ),
    )

private fun activityLabel(timestamp: Double?): String {
    if (timestamp == null || timestamp <= 0) return "no activity yet"
    val now = System.currentTimeMillis() / 1000.0
    val elapsed = now - timestamp
    if (elapsed < 45) return "just now"
    if (elapsed < 90) return "1 min ago"
    if (elapsed < 60 * 60) return "${(elapsed / 60).toInt()} min ago"
    if (elapsed < 2 * 60 * 60) return "1 hr ago"
    if (elapsed < 24 * 60 * 60) return "${(elapsed / 3600).toInt()} hr ago"
    if (elapsed < 7 * 24 * 60 * 60) return "${(elapsed / 86400).toInt()} d ago"
    return SimpleDateFormat("MMM d", Locale.getDefault()).format(Date((timestamp * 1000).toLong()))
}

@Composable
private fun CreateRoomSheet(
    api: RoomsApi,
    seatableProfiles: List<String>,
    onDismiss: () -> Unit,
    onCreated: (RoomSummary) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var name by remember { mutableStateOf("") }
    var selected by remember { mutableStateOf<Set<String>>(emptySet()) }
    var style by remember { mutableStateOf("hangout") }
    var routing by remember { mutableStateOf("auto") }
    var leadProfile by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var createdButUnconfigured by remember { mutableStateOf<RoomSummary?>(null) }

    fun toggle(profile: String) {
        selected = if (profile in selected) {
            selected - profile
        } else {
            if (selected.size >= 6) return
            selected + profile
        }
        if (routing == "lead" && leadProfile !in selected) leadProfile = selected.firstOrNull()
    }

    val ready = name.trim().isNotEmpty() && selected.size in 2..6 && (routing != "lead" || leadProfile != null)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = Theme.canvas,
        contentColor = Theme.text,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .navigationBarsPadding()
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("New room", style = Theme.body.copy(fontWeight = FontWeight.SemiBold, color = Theme.textBright), modifier = Modifier.weight(1f))
                InterfrangeAction(onClick = onDismiss, tint = Theme.textDim, enabled = !busy) {
                    Text("Close", style = Theme.monoLabel)
                }
            }
            InterfrangeField(value = name, onValueChange = { name = it }, placeholder = "Room name")

            Text("Members", style = Theme.monoLabel.copy(color = Theme.textFaint))
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                for (profile in seatableProfiles) {
                    val checked = profile in selected
                    val enabled = checked || selected.size < 6
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clickable(enabled = enabled && !busy) { toggle(profile) }
                            .padding(vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Checkbox(
                            checked = checked,
                            onCheckedChange = null,
                            enabled = enabled && !busy,
                            colors = CheckboxDefaults.colors(checkedColor = Theme.accent, uncheckedColor = Theme.textFaint),
                        )
                        Text(profile, style = Theme.body.copy(fontSize = 15.sp, color = if (enabled) Theme.text else Theme.textFaint))
                    }
                }
            }
            Text(
                "${selected.size} selected · choose 2 to 6",
                style = Theme.body.copy(fontSize = 13.sp, color = if (selected.size in 2..6) Theme.textDim else Theme.textFaint),
            )

            Text("Style", style = Theme.monoLabel.copy(color = Theme.textFaint))
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                for ((key, label) in listOf("hangout" to "hangout", "team" to "team")) {
                    InterfrangeAction(
                        onClick = {
                            style = key
                            routing = if (key == "hangout") "auto" else "everyone"
                        },
                        enabled = !busy,
                        tint = if (style == key) Theme.accent else Theme.textDim,
                    ) {
                        Text((if (style == key) "● " else "○ ") + label, style = Theme.monoLabel)
                    }
                }
            }

            Text("Routing", style = Theme.monoLabel.copy(color = Theme.textFaint))
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                for (mode in listOf("everyone", "lead", "auto")) {
                    InterfrangeAction(
                        onClick = {
                            routing = mode
                            if (mode == "lead" && leadProfile == null) leadProfile = selected.firstOrNull()
                        },
                        enabled = !busy,
                        tint = if (routing == mode) Theme.accent else Theme.textDim,
                    ) {
                        Text((if (routing == mode) "● " else "○ ") + mode, style = Theme.monoLabel)
                    }
                }
            }
            if (routing == "lead") {
                Text("Lead", style = Theme.monoLabel.copy(color = Theme.textFaint))
                if (selected.isEmpty()) {
                    Text("Choose members first.", style = Theme.body.copy(fontSize = 13.sp, color = Theme.textDim))
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        for (profile in selected) {
                            InterfrangeAction(
                                onClick = { leadProfile = profile },
                                enabled = !busy,
                                tint = if (leadProfile == profile) Theme.accent else Theme.textDim,
                            ) {
                                Text((if (leadProfile == profile) "● " else "○ ") + profile, style = Theme.body.copy(fontSize = 14.sp))
                            }
                        }
                    }
                }
            }

            error?.let { Text(it, style = Theme.body.copy(fontSize = 13.sp, color = Theme.error)) }
            val unconfigured = createdButUnconfigured
            if (unconfigured != null) {
                InterfrangeAction(onClick = { onCreated(unconfigured) }) {
                    Text("Open the created room", style = Theme.body.copy(fontSize = 15.sp))
                }
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (busy) Blocks()
                    InterfrangeAction(
                        onClick = {
                            if (!ready || busy) return@InterfrangeAction
                            busy = true
                            error = null
                            scope.launch {
                                try {
                                    val response = api.create(name.trim(), selected.map { RoomMemberSpec(it) })
                                    val room = response.room ?: throw BridgeFailure.Missing("the created room")
                                    val isHangout = style == "hangout"
                                    if (routing != "everyone" || isHangout) {
                                        try {
                                            val lead = leadProfile
                                            val leadMemberId = if (routing == "lead" && lead != null) {
                                                room.members.orEmpty().firstOrNull {
                                                    it.profile.equals(lead, ignoreCase = true) || it.handle.equals(lead, ignoreCase = true)
                                                }?.memberId ?: lead
                                            } else null
                                            api.context(
                                                room.stableId,
                                                purpose = if (isHangout) "Casual friend group chat — short human texts, lurk often, no assistant mode" else "",
                                                notes = if (isHangout) "Reply like a real person in a group chat. Never end messages by @mentioning someone just to pass the turn. Return (pass) when you have nothing to add." else "",
                                                routing = routing,
                                                leadMemberId = leadMemberId,
                                            )
                                        } catch (exception: CancellationException) {
                                            throw exception
                                        } catch (exception: Exception) {
                                            createdButUnconfigured = room
                                            error = "The room was created, but its routing could not be saved: ${BridgeFailure.friendly(exception, api.host)}"
                                            return@launch
                                        }
                                    }
                                    onCreated(room)
                                } catch (exception: CancellationException) {
                                    throw exception
                                } catch (exception: Exception) {
                                    error = BridgeFailure.friendly(exception, api.host)
                                } finally {
                                    busy = false
                                }
                            }
                        },
                        enabled = ready && !busy,
                    ) {
                        Text("Create room", style = Theme.body.copy(fontSize = 15.sp))
                    }
                    InterfrangeAction(onClick = onDismiss, enabled = !busy, tint = Theme.textDim) {
                        Text("Cancel", style = Theme.body.copy(fontSize = 15.sp))
                    }
                }
            }
        }
    }
}
