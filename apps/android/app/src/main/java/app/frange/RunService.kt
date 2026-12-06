package app.frange

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import app.frange.kit.RunNotifier
import app.frange.mobile.R
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch

/**
 * Keeps the process at foreground priority while a reply is running and owns
 * the status notifications. Networking stays in ChatModel; this service only
 * observes RunNotifier.
 */
class RunService : Service() {
    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var foreground = false

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        createChannels()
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
        return START_STICKY
    }

    override fun onDestroy() {
        serviceScope.cancel()
        foreground = false
        super.onDestroy()
    }

    private fun createChannels() {
        if (Build.VERSION.SDK_INT < 26) return
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_RUN, "Replies in progress", NotificationManager.IMPORTANCE_LOW).apply {
                description = "Ongoing Interfrange replies"
                setSound(null, null)
                enableVibration(false)
            }
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_ATTENTION, "Needs you", NotificationManager.IMPORTANCE_HIGH).apply {
                description = "Interfrange needs an approval or an answer"
            }
        )
        manager.createNotificationChannel(
            NotificationChannel(CHANNEL_FINISHED, "Finished replies", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "Replies that finished while Interfrange was closed"
            }
        )
    }

    private fun notificationsEnabled(): Boolean =
        getSharedPreferences("app.frange.settings", Context.MODE_PRIVATE)
            .getBoolean("frangeNotifications", true)

    private fun openPendingIntent(state: RunNotifier.RunState): PendingIntent {
        val intent = Intent(this, MainActivity::class.java).apply {
            action = ACTION_OPEN_THREAD
            addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
            putExtra(EXTRA_THREAD_ID, state.threadId)
            putExtra(EXTRA_SELECTION, state.selection)
            putExtra(EXTRA_TITLE, state.title)
        }
        return PendingIntent.getActivity(
            this,
            state.threadId.hashCode(),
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

    private fun runNotification(state: RunNotifier.RunState): Notification {
        val stopIntent = PendingIntent.getService(
            this,
            1,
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

    private fun ensureForeground() {
        val state = RunNotifier.state.value ?: return
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(ID_RUN, runNotification(state), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
            } else {
                @Suppress("DEPRECATION")
                startForeground(ID_RUN, runNotification(state))
            }
            foreground = true
        } catch (_: SecurityException) {
            // Notification permission denial must not prevent the stream from continuing.
        }
    }

    private fun render(state: RunNotifier.RunState) {
        ensureForeground()
        if (foreground) {
            runCatching { NotificationManagerCompat.from(this).notify(ID_RUN, runNotification(state)) }
        }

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
                        .setPublicVersion(publicNotification("Interfrange · Needs you"))
                        .setContentIntent(openPendingIntent(state))
                        .build()
                    runCatching { NotificationManagerCompat.from(this).notify(ID_ATTENTION, notification) }
                }
            }
            else -> NotificationManagerCompat.from(this).cancel(ID_ATTENTION)
        }

        if (state.terminal) {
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
                runCatching { NotificationManagerCompat.from(this).notify(ID_FINISHED, builder.build()) }
            }
            NotificationManagerCompat.from(this).cancel(ID_ATTENTION)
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

        private const val ACTION_STOP = "app.frange.action.STOP_RUN"
        private const val CHANNEL_RUN = "frange_run"
        private const val CHANNEL_ATTENTION = "frange_needs_you"
        private const val CHANNEL_FINISHED = "frange_finished"
        private const val ID_RUN = 4101
        private const val ID_ATTENTION = 4102
        private const val ID_FINISHED = 4103
        private const val ACCENT = 0xFF8DB8E8.toInt()

        fun start(context: Context) {
            runCatching {
                ContextCompat.startForegroundService(
                    context.applicationContext,
                    Intent(context.applicationContext, RunService::class.java),
                )
            }
        }
    }
}
