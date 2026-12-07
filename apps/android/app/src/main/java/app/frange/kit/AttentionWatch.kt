package app.frange.kit

import kotlinx.serialization.Serializable

/**
 * The decision engine behind RunService's attention polling, kept free of Android
 * types so the dedupe, backoff and transition rules are directly unit-testable.
 *
 * One poll round feeds in everything the bridge currently knows (pending prompts,
 * running conversations); the watcher answers which notifications to post or cancel
 * and how long to wait before the next round. State survives process death through
 * [encode]/[restore], so a restarted service never re-notifies an item the user was
 * already told about, yet still reports a reply that finished while the phone was dead.
 */
class AttentionWatch(private val nowMs: () -> Long = { System.currentTimeMillis() }) {

    enum class Kind { Approval, Question, Request }

    /** One thing Hermes (or a coding agent) is waiting on the user for, as one poll saw it. */
    data class Attention(
        /** Stable identity across polls and process restarts (`cp:<promptId>`, `lr:<requestId>`). */
        val key: String,
        /** Coverage group: cancellations only apply when this source was read in the same round. */
        val source: String,
        /** The conversation this belongs to (`session:<id>` / `agentThread:<id>`), for suppression. */
        val rowKey: String,
        val kind: Kind,
        val title: String,
        val text: String,
        val openId: String,
        val selection: String?,
    )

    /** One conversation's running state as one poll round saw it. */
    data class Row(
        /** `session:<id>` or `agentThread:<threadId>` — same shape as the app's deep-link selections. */
        val key: String,
        val running: Boolean,
        val title: String,
        val lastActiveAtMs: Long,
        val openId: String,
        val selection: String?,
        val replyPreview: String? = null,
    )

    /** A conversation whose reply finished, ready for the service to phrase as a notification. */
    data class Finished(
        val key: String,
        val title: String,
        val replyPreview: String?,
        val openId: String,
        val selection: String?,
    )

    data class Outcome(
        val postAttention: List<Attention>,
        /** Attention notification tags to cancel (answered elsewhere, or the app took them over). */
        val cancelAttention: List<String>,
        val postFinished: List<Finished>,
        val delayMs: Long,
    )

    @Serializable
    data class Memory(
        val notified: Map<String, Notified> = emptyMap(),
        val running: Map<String, Long> = emptyMap(),
    ) {
        @Serializable
        data class Notified(val at: Long, val source: String, val settled: Boolean = false)
    }

    private val notified = mutableMapOf<String, Memory.Notified>()
    private val running = mutableMapOf<String, Long>()
    /** Runtime-only proof that this process saw the row running; restored state cannot prove that. */
    private val liveRunning = mutableSetOf<String>()
    /** Consecutive rounds that were uninteresting or unreachable; drives the exponential backoff. */
    private var streak = 0

    fun restore(encoded: String?) {
        if (encoded.isNullOrEmpty()) return
        val memory = runCatching { BridgeJson.decodeFromString<Memory>(encoded) }.getOrNull() ?: return
        notified.clear()
        notified.putAll(memory.notified)
        running.clear()
        running.putAll(memory.running)
        // Restored running rows are evidence, not eyewitness testimony: only rows this
        // process sees running may bypass the finished-at freshness check below.
        liveRunning.clear()
    }

    fun encode(): String =
        BridgeJson.encodeToString(Memory.serializer(), Memory(notified.toMap(), running.toMap()))

    /** The poll never completed: nothing is cancelled and nothing is learnt, the cadence just backs off. */
    fun observeFailed(): Long {
        streak += 1
        return delayFor(streak)
    }

    /**
     * One successful poll round.
     *
     * @param coveredSources attention sources this round actually read (a deep probe that failed
     * leaves its source uncovered, so its items neither post nor cancel — no notification thrash).
     * @param suppressKeys conversations an in-process stream is already tracking; their items are
     * owned by the live surface, never by the poller.
     * @param notifyFinished false while the app is in front (the reply is already on screen); the
     * state machine still consumes the transition so nothing fires late.
     */
    fun observe(
        attention: List<Attention>,
        rows: List<Row>,
        coveredSources: Set<String>,
        suppressKeys: Set<String>,
        notifyFinished: Boolean,
    ): Outcome {
        val now = nowMs()
        notified.entries.removeIf { now - it.value.at > EXPIRE_MS }

        val post = mutableListOf<Attention>()
        val cancel = mutableListOf<String>()
        val present = attention.map { it.key }.toSet()
        for (item in attention) {
            if (item.rowKey in suppressKeys) {
                // Suppression is a handoff, not an answer: forget the item so the poller
                // owns it again when the live surface lets go while it is still open.
                val existing = notified.remove(item.key)
                if (existing?.settled == false) cancel += item.key
                continue
            }
            if (item.key !in notified) {
                post += item
                notified[item.key] = Memory.Notified(now, item.source)
            }
        }
        for ((key, meta) in notified.entries.toList()) {
            if (key in present || meta.settled || meta.source !in coveredSources) continue
            // An answered request keeps a tombstone until expiry. Prompt ids are stable,
            // so a restarted service (or a stale deep probe) must never re-post one the
            // user was already told about; the cancellation itself is emitted only once.
            notified[key] = meta.copy(settled = true)
            cancel += key
        }

        val finished = mutableListOf<Finished>()
        val seenKeys = rows.map { it.key }.toSet()
        for (row in rows) {
            if (row.running) {
                running.putIfAbsent(row.key, now)
                liveRunning += row.key
            } else {
                running.remove(row.key) ?: continue
                val live = liveRunning.remove(row.key)
                // A running→idle edge seen by this live process is fresh by construction.
                // The timestamp only arbitrates restored state, where the finish may have
                // happened long before the service came back.
                val fresh = live || now - row.lastActiveAtMs in 0..FINISHED_FRESH_MS
                if (fresh && row.key !in suppressKeys && notifyFinished) {
                    finished += Finished(row.key, row.title, row.replyPreview, row.openId, row.selection)
                }
            }
        }
        // A conversation that fell out of the list entirely cannot be told apart from one
        // still running: forget it silently rather than fire on a guess.
        for (key in running.keys.toList()) if (key !in seenKeys) {
            running.remove(key)
            liveRunning.remove(key)
        }

        val interesting = attention.isNotEmpty() || rows.any { it.running }
        streak = if (interesting) 0 else streak + 1
        return Outcome(post, cancel, finished, delayFor(streak))
    }

    companion object {
        const val BASE_MS = 30_000L
        const val MAX_MS = 300_000L
        /** A finish older than this is history, not news — it happened while the watch was away for good. */
        const val FINISHED_FRESH_MS = 2L * 60 * 60 * 1000
        /** Notified keys older than this are forgotten so the store stays small. */
        const val EXPIRE_MS = 7L * 24 * 60 * 60 * 1000

        /** 30 s while things happen, doubling to a 5 minute ceiling when nothing does. */
        fun delayFor(streak: Int): Long {
            val factor = 1L shl streak.coerceIn(0, 4)
            return (BASE_MS * factor).coerceAtMost(MAX_MS)
        }
    }
}
