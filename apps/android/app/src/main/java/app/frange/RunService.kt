package app.frange

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.frange.bridge.BridgeClient
import app.frange.kit.AgentThread
import app.frange.kit.AttentionWatch
import app.frange.kit.BotSummary
import app.frange.kit.BridgeRequest
import app.frange.kit.Pairing
import app.frange.kit.RunNotifier
import app.frange.kit.SessionSummary
import app.frange.kit.ThreadRecord
import app.frange.kit.arr
import app.frange.kit.bool
import app.frange.kit.get
import app.frange.kit.jsonBool
import app.frange.kit.jsonString
import app.frange.kit.num
import app.frange.kit.obj
import app.frange.kit.str
import app.frange.mobile.R
import app.frange.store.TokenStore
import kotlin.math.max
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/**
 * Keeps the process at foreground priority while a reply is running and, when
 * attention notifications are enabled, polls the bridge for questions and
 * finished replies the live screens are not already watching.
 *
 * Networking for a live stream stays in ChatModel. The poll is deliberately
 * small: the list endpoints every round, plus a metadata-only session.resume
 * for sessions that are running (canonical prompts live in its `prompts`
 * snapshot) and for bot chats, whose list row has no running flag. There is no
 * boot receiver in v1: the service starts when the app process starts and dies
 * with it.
 */
class RunService : Service() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val prefs by lazy { getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE) }
    private val watch = AttentionWatch()
    private var watchJob: Job? = null
    private var watchRestored = false
    private var foreground = false
    private var terminalHandled: String? = null
    private var clientKey: String? = null
    private var client: BridgeClient? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannels()
        restoreWatch()
        serviceScope.launch {
            RunNotifier.state.collect { state ->
                if (state != null) render(state)
            }
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            RunNotifier.requestStop()
            return START_NOT_STICKY
        }
        ensureForeground()
        updatePolling()
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        watchJob?.cancel()
        serviceScope.cancel()
        foreground = false
        super.onDestroy()
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT < 26) return
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_RUN, "Replies in progress", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Ongoing Interfrange replies and the background attention watcher"
                setSound(null, null)
                enableVibration(false)
            }
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ATTENTION, "Needs attention", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Interfrange needs an approval or an answer"
            }
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_FINISHED, "Replies", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Replies that finished while Interfrange was closed"
            }
        )
    }

    private fun notificationsEnabled(): Boolean = prefs.getBoolean(PREF_NOTIFICATIONS, true)

    private fun attentionEnabled(): Boolean = prefs.getBoolean(PREF_ATTENTION_NOTIFICATIONS, false)

    private fun canPostNotifications(): Boolean =
        Build.VERSION.SDK_INT < 33 ||
            ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

    private fun pairedClient(): BridgeClient? {
        val address = Pairing.normalizeBaseURL(prefs.getString("bridgeHost", "") ?: "") ?: return null
        val token = TokenStore.load(this)?.takeIf { it.isNotEmpty() } ?: return null
        val key = "$address|$token"
        val existing = client
        if (existing != null && clientKey == key) return existing
        val created = BridgeClient(address, token)
        client = created
        clientKey = key
        return created
    }

    private fun restoreWatch() {
        if (watchRestored) return
        watch.restore(prefs.getString(PREF_WATCH_MEMORY, null))
        watchRestored = true
    }

    private fun persistWatch() {
        prefs.edit().putString(PREF_WATCH_MEMORY, watch.encode()).apply()
    }

    private fun updatePolling() {
        val client = pairedClient()
        if (!attentionEnabled() || client == null) {
            watchJob?.cancel()
            watchJob = null
            return
        }
        if (watchJob?.isActive == true) return
        restoreWatch()
        watchJob = serviceScope.launch { pollLoop() }
    }

    private suspend fun pollLoop() {
        while (true) {
            val current = pairedClient()
            val wait = if (current == null) {
                AttentionWatch.BASE_MS
            } else {
                try {
                    pollRound(current)
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    watch.observeFailed()
                }
            }
            persistWatch()
            delay(wait)
        }
    }

    private data class Catalogue(
        val sessions: List<SessionSummary>,
        val threads: List<ThreadRecord>,
        val agentThreads: List<AgentThread>,
        val bots: List<BotSummary>,
        val requests: List<BridgeRequest>,
    )

    private data class ProbeTarget(val key: String, val sessionId: String, val profile: String?)

    private suspend fun loadCatalogue(client: BridgeClient): Catalogue = coroutineScope {
        val sessions = async { client.sessions("") }
        val threads = async { client.threads() }
        val agentThreads = async { client.agentThreads() }
        val bots = async { client.bots() }
        val requests = async { client.pendingRequests() }
        Catalogue(
            sessions.await().sessions.orEmpty(),
            threads.await().threads.orEmpty(),
            agentThreads.await().threads.orEmpty(),
            bots.await().bots.orEmpty(),
            requests.await().requests.orEmpty(),
        )
    }

    private suspend fun pollRound(client: BridgeClient): Long {
        val catalogue = loadCatalogue(client)
        val sessionRows = catalogue.sessions.mapNotNull(::sessionRow)
        val agentRows = catalogue.agentThreads.mapNotNull(::agentRow)

        val probeTargets = mutableListOf<ProbeTarget>()
        for (row in sessionRows) {
            if (row.running) probeTargets += ProbeTarget(row.key, row.openId, null)
        }
        for (bot in catalogue.bots) {
            val profile = bot.name?.takeIf { it.isNotEmpty() } ?: continue
            val canonical = bot.canonicalId?.takeIf { it.isNotEmpty() } ?: continue
            val key = "bot:$profile"
            probeTargets += ProbeTarget(key, canonical, if (profile == "default") null else profile)
        }
        val probes = probeAll(client, probeTargets)

        val rows = mutableListOf<AttentionWatch.Row>()
        val attention = mutableListOf<AttentionWatch.Attention>()
        val covered = mutableSetOf(SOURCE_LEGACY)

        for (row in sessionRows) {
            val snapshot = probes[row.key]
            val running = snapshotRunning(snapshot, row.running)
            val probedAt = snapshot?.let(::snapshotLastActiveMs) ?: 0L
            val effective = row.copy(running = running, lastActiveAtMs = max(row.lastActiveAtMs, probedAt))
            rows += effective
            // An idle canonical session cannot hold a prompt. A running one is covered
            // only when its metadata probe actually answered; otherwise old notifications
            // stay up rather than flapping on a network failure.
            if (!row.running || snapshot != null) covered += row.key
            if (snapshot != null) attention += promptAttentions(snapshot, effective)
        }
        rows += agentRows

        for (bot in catalogue.bots) {
            val profile = bot.name?.takeIf { it.isNotEmpty() } ?: continue
            val canonical = bot.canonicalId?.takeIf { it.isNotEmpty() } ?: continue
            val key = "bot:$profile"
            val snapshot = probes[key] ?: continue
            val lastActive = snapshotLastActiveMs(snapshot) ?: System.currentTimeMillis()
            val row = AttentionWatch.Row(
                key = key,
                running = snapshotRunning(snapshot, false),
                title = bot.title?.takeIf { it.isNotBlank() } ?: profile,
                lastActiveAtMs = lastActive,
                openId = canonical,
                selection = key,
                replyPreview = bot.preview,
            )
            rows += row
            covered += key
            attention += promptAttentions(snapshot, row)
        }

        attention += legacyAttentions(catalogue)

        val outcome = watch.observe(
            attention = attention,
            rows = rows,
            coveredSources = covered,
            suppressKeys = suppressedKeys(catalogue.threads),
            notifyFinished = !RunNotifier.appInForeground,
        )
        publish(outcome)
        return outcome.delayMs
    }

    private fun sessionRow(summary: SessionSummary): AttentionWatch.Row? {
        val id = summary.id?.takeIf { it.isNotEmpty() } ?: return null
        val at = ((summary.lastActiveAt ?: summary.startedAt ?: 0.0) * 1000).toLong()
        val title = summary.title?.takeIf { it.isNotBlank() }
            ?: summary.preview?.takeIf { it.isNotBlank() }
            ?: "Untitled conversation"
        return AttentionWatch.Row(
            key = "session:$id",
            running = summary.running == true,
            title = title,
            lastActiveAtMs = at,
            openId = id,
            selection = "session:$id",
            replyPreview = summary.lastReply?.takeIf { it.isNotBlank() } ?: summary.preview,
        )
    }

    private fun agentRow(thread: AgentThread): AttentionWatch.Row? {
        val id = thread.threadId?.takeIf { it.isNotEmpty() } ?: return null
        val title = thread.title?.takeIf { it.isNotBlank() }
            ?: thread.project?.takeIf { it.isNotBlank() }
            ?: "Agent conversation"
        return AttentionWatch.Row(
            key = "agentThread:$id",
            running = thread.running == true,
            title = title,
            // Agent thread timestamps come from the bridge registry in milliseconds.
            lastActiveAtMs = (thread.updatedAt ?: 0.0).toLong(),
            openId = id,
            selection = "agentThread:$id",
        )
    }

    private suspend fun probeAll(client: BridgeClient, targets: List<ProbeTarget>): Map<String, JsonObject?> = coroutineScope {
        targets.map { target ->
            async {
                target.key to runCatching {
                    val params = mutableMapOf<String, JsonElement>(
                        "session_id" to jsonString(target.sessionId),
                        "omit_messages" to jsonBool(true),
                    )
                    if (!target.profile.isNullOrEmpty()) params["profile"] = jsonString(target.profile)
                    client.rpcResult("session.resume", params, timeoutMs = 15_000)?.obj
                }.getOrNull()
            }
        }.awaitAll().toMap()
    }

    private fun snapshotRunning(snapshot: JsonObject?, fallback: Boolean): Boolean {
        if (snapshot == null) return fallback
        return snapshot["running"].bool ?: snapshot["info"]["running"].bool ?: fallback
    }

    private fun snapshotLastActiveMs(snapshot: JsonObject): Long? {
        val seconds = snapshot["info"]["last_active_at"].num ?: snapshot["info"]["started_at"].num
        return seconds?.let { (it * 1000).toLong() }
    }

    private fun promptAttentions(snapshot: JsonObject, row: AttentionWatch.Row): List<AttentionWatch.Attention> {
        val prompts = snapshot["prompts"].arr ?: return emptyList()
        return prompts.mapNotNull { element ->
            val prompt = element.obj ?: return@mapNotNull null
            val id = prompt["prompt_id"].str?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val kind = when (prompt["kind"].str) {
                "approval" -> AttentionWatch.Kind.Approval
                "clarify" -> AttentionWatch.Kind.Question
                else -> AttentionWatch.Kind.Request
            }
            val firstQuestion = prompt["questions"].arr?.firstOrNull()
            val primary = when (kind) {
                AttentionWatch.Kind.Approval -> prompt["description"].str
                AttentionWatch.Kind.Question -> prompt["question"].str ?: firstQuestion["question"].str
                AttentionWatch.Kind.Request -> prompt["description"].str ?: prompt["question"].str
            }
            val detail = prompt["command"].str ?: prompt["path"].str ?: prompt["host"].str ?: prompt["label"].str
            AttentionWatch.Attention(
                key = "cp:$id",
                source = row.key,
                rowKey = row.key,
                kind = kind,
                title = row.title,
                text = phrase(
                    primary,
                    detail,
                    when (kind) {
                        AttentionWatch.Kind.Approval -> "Needs your approval"
                        AttentionWatch.Kind.Question -> "Has a question"
                        AttentionWatch.Kind.Request -> "Needs an answer"
                    },
                ),
                openId = row.openId,
                selection = row.selection,
            )
        }
    }

    private fun legacyAttentions(catalogue: Catalogue): List<AttentionWatch.Attention> {
        val sessionIds = catalogue.sessions.mapNotNull { it.id }.toSet()
        return catalogue.requests.mapNotNull { request ->
            val id = request.id?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val sessionId = request.sessionId?.takeIf { it.isNotEmpty() } ?: return@mapNotNull null
            val matches = catalogue.threads.filter { it.sessionId == sessionId }
            val record = matches.firstOrNull { it.threadId?.let(sessionIds::contains) == true }
                ?: matches.firstOrNull { it.threadId != null && it.threadId == it.sessionId }
                ?: matches.firstOrNull()
            val openId = record?.threadId?.takeIf { it.isNotEmpty() } ?: sessionId
            val selection = "session:$openId"
            val row = catalogue.sessions.firstOrNull { it.id == openId || it.id == sessionId }
            val method = request.method.orEmpty()
            val lower = method.lowercase()
            val kind = when {
                "approval" in lower -> AttentionWatch.Kind.Approval
                "clarify" in lower || "question" in lower -> AttentionWatch.Kind.Question
                else -> AttentionWatch.Kind.Request
            }
            val params = request.params
            val primary = params?.get("description").str
                ?: params?.get("question").str
                ?: params?.get("prompt").str
            val detail = params?.get("command").str
                ?: params?.get("path").str
                ?: params?.get("host").str
                ?: params?.get("label").str
            val fallback = when (kind) {
                AttentionWatch.Kind.Approval -> "Needs your approval"
                AttentionWatch.Kind.Question -> "Has a question"
                AttentionWatch.Kind.Request -> "${method.substringAfterLast('.').ifBlank { "A request" }} needs an answer"
            }
            AttentionWatch.Attention(
                key = "lr:$id",
                source = SOURCE_LEGACY,
                rowKey = selection,
                kind = kind,
                title = row?.title?.takeIf { it.isNotBlank() }
                    ?: record?.title?.takeIf { it.isNotBlank() }
                    ?: row?.preview?.takeIf { it.isNotBlank() }
                    ?: "Interfrange",
                text = phrase(primary, detail, fallback),
                openId = openId,
                selection = selection,
            )
        }
    }

    private fun suppressedKeys(threads: List<ThreadRecord>): Set<String> {
        val state = RunNotifier.state.value ?: return emptySet()
        if (state.terminal) return emptySet()
        val keys = mutableSetOf<String>()
        state.selection?.let { keys += it }
        keys += "session:${state.threadId}"
        keys += "agentThread:${state.threadId}"
        for (record in threads) {
            if (record.threadId == state.threadId || record.sessionId == state.threadId) {
                record.threadId?.let { keys += "session:$it" }
                record.sessionId?.let { keys += "session:$it" }
            }
        }
        return keys
    }

    private fun phrase(primary: String?, detail: String?, fallback: String): String {
        val first = compact(primary)
        val second = compact(detail, 120)
        val merged = when {
            first.isEmpty() -> second
            second.isEmpty() || second == first -> first
            else -> "$first — $second"
        }
        return compact(merged.ifBlank { fallback })
    }

    private fun compact(text: String?, limit: Int = 180): String =
        (text ?: "").replace(WHITESPACE, " ").trim().take(limit)

    private fun publish(outcome: AttentionWatch.Outcome) {
        for (key in outcome.cancelAttention) cancelAttentionNotification(key)
        for (item in outcome.postAttention) postAttention(item)
        for (finished in outcome.postFinished) postFinished(finished)
    }

    private fun openPendingIntent(threadId: String, selection: String?, title: String): PendingIntent {
        val intent = Intent(this, MainActivity::class.java).apply {
            action = ACTION_OPEN_THREAD
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(EXTRA_THREAD_ID, threadId)
            putExtra(EXTRA_SELECTION, selection)
            putExtra(EXTRA_TITLE, title)
        }
        return PendingIntent.getActivity(
            this,
            (threadId + "|" + selection).hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun openPendingIntent(state: RunNotifier.RunState): PendingIntent =
        openPendingIntent(state.threadId, state.selection, state.title)

    private fun openAppPendingIntent(): PendingIntent {
        val intent = Intent(this, MainActivity::class.java).apply {
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
        }
        return PendingIntent.getActivity(
            this,
            1,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    }

    private fun publicNotification(text: String): Notification =
        NotificationCompat.Builder(this, CHANNEL_RUN)
            .setSmallIcon(R.drawable.ic_stat_frange)
            .setContentTitle("Interfrange")
            .setContentText(text)
            .setOngoing(true)
            .build()

    private fun watchNotification(): Notification =
        NotificationCompat.Builder(this, CHANNEL_RUN)
            .setSmallIcon(R.drawable.ic_stat_frange)
            .setColor(ACCENT)
            .setContentTitle("Interfrange")
            .setContentText(if (attentionEnabled()) "Watching for questions and finished replies" else "Keeping Interfrange active")
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicNotification("Interfrange"))
            .setContentIntent(openAppPendingIntent())
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .build()

    private fun runNotification(state: RunNotifier.RunState): Notification {
        val stopIntent = PendingIntent.getService(
            this,
            2,
            Intent(this, RunService::class.java).setAction(ACTION_STOP),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val builder = NotificationCompat.Builder(this, CHANNEL_RUN)
            .setSmallIcon(R.drawable.ic_stat_frange)
            .setColor(ACCENT)
            .setContentTitle(state.title)
            .setContentText(state.phaseText)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_PROGRESS)
            .setWhen(state.startedAt)
            .setUsesChronometer(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicNotification("Interfrange · Working"))
            .setContentIntent(openPendingIntent(state))
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(0, "Stop", stopIntent)
        if (Build.VERSION.SDK_INT >= 36) {
            builder.setRequestPromotedOngoing(true)
        }
        return builder.build()
    }

    private fun startForegroundNotification(notification: Notification) {
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(ID_RUN, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                @Suppress("DEPRECATION")
                startForeground(ID_RUN, notification)
            }
            foreground = true
        } catch (_: SecurityException) {
            // Notification permission denial must not prevent the stream from continuing.
        }
    }

    private fun ensureForeground() {
        val state = RunNotifier.state.value
        val notification = if (state != null && !state.terminal) runNotification(state) else watchNotification()
        startForegroundNotification(notification)
    }

    private fun safeNotify(id: Int, notification: Notification, tag: String? = null) {
        if (!canPostNotifications()) return
        try {
            val manager = NotificationManagerCompat.from(this)
            if (tag == null) manager.notify(id, notification) else manager.notify(tag, id, notification)
        } catch (_: SecurityException) {
            // Permission can be withdrawn between checking and posting.
        } catch (_: IllegalArgumentException) {
            // A notification channel can also be removed while this service runs.
        }
    }

    private fun cancelAttentionNotification(key: String) {
        NotificationManagerCompat.from(this).cancel(attentionTag(key), ID_ATTENTION_ITEM)
    }

    private fun attentionTag(key: String) = "attention:$key"
    private fun finishedTag(key: String) = "finished:$key"

    private fun postAttention(item: AttentionWatch.Attention) {
        val kind = when (item.kind) {
            AttentionWatch.Kind.Approval -> "Approval"
            AttentionWatch.Kind.Question -> "Question"
            AttentionWatch.Kind.Request -> "Request"
        }
        val notification = NotificationCompat.Builder(this, CHANNEL_ATTENTION)
            .setSmallIcon(R.drawable.ic_stat_frange)
            .setColor(ACCENT)
            .setContentTitle(item.title.ifBlank { "Interfrange" })
            .setContentText(item.text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(item.text))
            .setSubText(kind)
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_REMINDER)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicNotification("Interfrange · Needs attention"))
            .setContentIntent(openPendingIntent(item.openId, item.selection, item.title))
            .build()
        safeNotify(ID_ATTENTION_ITEM, notification, attentionTag(item.key))
    }

    private fun postFinished(finished: AttentionWatch.Finished) {
        val text = finished.replyPreview?.takeIf { it.isNotBlank() }?.let { compact(it) } ?: "Reply finished."
        val notification = NotificationCompat.Builder(this, CHANNEL_FINISHED)
            .setSmallIcon(R.drawable.ic_stat_frange)
            .setColor(ACCENT)
            .setContentTitle(finished.title.ifBlank { "Interfrange" })
            .setContentText(text)
            .setStyle(NotificationCompat.BigTextStyle().bigText(text))
            .setAutoCancel(true)
            .setOnlyAlertOnce(true)
            .setCategory(NotificationCompat.CATEGORY_MESSAGE)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setPublicVersion(publicNotification("Interfrange · Reply ready"))
            .setContentIntent(openPendingIntent(finished.openId, finished.selection, finished.title))
            .build()
        safeNotify(ID_FINISHED_ITEM, notification, finishedTag(finished.key))
    }

    private fun render(state: RunNotifier.RunState) {
        if (!state.terminal) {
            terminalHandled = null
            ensureForeground()
            if (foreground) safeNotify(ID_RUN, runNotification(state))

            when (state.phase) {
                RunNotifier.Phase.Approval, RunNotifier.Phase.Question -> {
                    if (notificationsEnabled()) {
                        val approval = state.phase == RunNotifier.Phase.Approval
                        val text = "${state.title} ${if (approval) "needs your approval" else "has a question"}"
                        val notification = NotificationCompat.Builder(this, CHANNEL_ATTENTION)
                            .setSmallIcon(R.drawable.ic_stat_frange)
                            .setColor(ACCENT)
                            .setContentTitle(text)
                            .setAutoCancel(true)
                            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                            .setPublicVersion(publicNotification("Interfrange · Needs attention"))
                            .setContentIntent(openPendingIntent(state))
                            .build()
                        safeNotify(ID_ATTENTION, notification)
                    } else {
                        NotificationManagerCompat.from(this).cancel(ID_ATTENTION)
                    }
                }
                else -> NotificationManagerCompat.from(this).cancel(ID_ATTENTION)
            }
            return
        }

        val terminalKey = "${state.threadId}:${state.endedAt}"
        if (terminalHandled != terminalKey) {
            terminalHandled = terminalKey
            if ((state.phase == RunNotifier.Phase.Done || state.phase == RunNotifier.Phase.Failed) &&
                !RunNotifier.appInForeground && notificationsEnabled()
            ) {
                val done = state.phase == RunNotifier.Phase.Done
                val builder = NotificationCompat.Builder(this, CHANNEL_FINISHED)
                    .setSmallIcon(R.drawable.ic_stat_frange)
                    .setColor(ACCENT)
                    .setContentTitle("${if (done) "Done" else "Error"} · ${state.title}")
                    .setAutoCancel(true)
                    .setOnlyAlertOnce(true)
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                    .setPublicVersion(publicNotification("Interfrange · Reply ready"))
                    .setContentIntent(openPendingIntent(state))
                val detail = if (done) state.replyPreview else state.detail
                if (!detail.isNullOrEmpty()) builder.setContentText(detail)
                safeNotify(ID_FINISHED, builder.build())
            }
        }
        NotificationManagerCompat.from(this).cancel(ID_ATTENTION)

        // The run's notification has done its job. The attention watcher still needs
        // a foreground notification of its own; without it, the service has no reason
        // to keep the process around and exits exactly as it did before this lane.
        if (attentionEnabled() && pairedClient() != null) {
            startForegroundNotification(watchNotification())
            updatePolling()
        } else {
            stopForeground(STOP_FOREGROUND_REMOVE)
            foreground = false
            stopSelf()
        }
    }

    companion object {
        const val ACTION_OPEN_THREAD = "app.frange.action.OPEN_THREAD"
        const val EXTRA_THREAD_ID = "app.frange.extra.THREAD_ID"
        const val EXTRA_SELECTION = "app.frange.extra.SELECTION"
        const val EXTRA_TITLE = "app.frange.extra.TITLE"
        const val PREF_ATTENTION_NOTIFICATIONS = "frangeAttentionNotifications"

        private const val ACTION_STOP = "app.frange.action.STOP_RUN"
        private const val CHANNEL_RUN = "frange_run"
        private const val CHANNEL_ATTENTION = "frange_needs_you"
        private const val CHANNEL_FINISHED = "frange_finished"
        private const val ID_RUN = 4101
        private const val ID_ATTENTION = 4102
        private const val ID_FINISHED = 4103
        private const val ID_ATTENTION_ITEM = 4201
        private const val ID_FINISHED_ITEM = 4202
        private const val ACCENT = 0xFF8DB8E8.toInt()
        private const val PREF_FILE = "app.frange.settings"
        private const val PREF_NOTIFICATIONS = "frangeNotifications"
        private const val PREF_WATCH_MEMORY = "frangeAttentionMemory"
        private const val SOURCE_LEGACY = "legacy"
        private val WHITESPACE = Regex("\\s+")

        fun start(context: Context) {
            runCatching {
                ContextCompat.startForegroundService(
                    context.applicationContext,
                    Intent(context.applicationContext, RunService::class.java),
                )
            }
        }

        /** Start or stop the watcher to match its setting, pairing state and any active run. */
        fun sync(context: Context) {
            val app = context.applicationContext
            val prefs = app.getSharedPreferences(PREF_FILE, Context.MODE_PRIVATE)
            val paired = Pairing.normalizeBaseURL(prefs.getString("bridgeHost", "") ?: "") != null &&
                !TokenStore.load(app).isNullOrEmpty()
            val attention = prefs.getBoolean(PREF_ATTENTION_NOTIFICATIONS, false) && paired
            val runActive = RunNotifier.state.value?.terminal == false
            if (attention || runActive) start(app)
            else app.stopService(Intent(app, RunService::class.java))
        }
    }
}
