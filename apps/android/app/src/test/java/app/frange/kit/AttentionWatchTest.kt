package app.frange.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AttentionWatchTest {
    private var now = 1_000_000L

    private fun watch(): AttentionWatch = AttentionWatch { now }

    private fun attention(
        key: String,
        rowKey: String = "session:s1",
        source: String = "session:s1",
    ) = AttentionWatch.Attention(
        key = key,
        source = source,
        rowKey = rowKey,
        kind = AttentionWatch.Kind.Approval,
        title = "Chat",
        text = "Needs your approval",
        openId = "s1",
        selection = "session:s1",
    )

    private fun row(
        key: String = "session:s1",
        running: Boolean,
        lastActiveAtMs: Long = now,
    ) = AttentionWatch.Row(
        key = key,
        running = running,
        title = "Chat",
        lastActiveAtMs = lastActiveAtMs,
        openId = key.removePrefix("session:"),
        selection = key,
    )

    private fun observe(
        w: AttentionWatch,
        attention: List<AttentionWatch.Attention> = emptyList(),
        rows: List<AttentionWatch.Row> = emptyList(),
        covered: Set<String> = attention.map { it.source }.toSet(),
        suppress: Set<String> = emptySet(),
        notifyFinished: Boolean = true,
    ) = w.observe(attention, rows, covered, suppress, notifyFinished)

    @Test
    fun attentionPostsOnceAndNeverRepeats() {
        val w = watch()
        val first = observe(w, attention = listOf(attention("cp:p1")))
        assertEquals(listOf("cp:p1"), first.postAttention.map { it.key })
        assertTrue(first.cancelAttention.isEmpty())

        val second = observe(w, attention = listOf(attention("cp:p1")))
        assertTrue(second.postAttention.isEmpty())
        assertTrue(second.cancelAttention.isEmpty())
    }

    @Test
    fun answeredAttentionCancelsAndDedupeSurvivesEncode() {
        val w = watch()
        observe(w, attention = listOf(attention("cp:p1")))
        val gone = observe(w, attention = emptyList(), covered = setOf("session:s1"))
        assertEquals(listOf("cp:p1"), gone.cancelAttention)

        // A fresh watcher fed the same encoded state never re-posts the item.
        val restored = watch()
        restored.restore(w.encode())
        val again = observe(restored, attention = listOf(attention("cp:p1")))
        assertTrue(again.postAttention.isEmpty())
    }

    @Test
    fun uncoveredSourceNeitherPostsNorCancels() {
        val w = watch()
        observe(w, attention = listOf(attention("cp:p1")))
        // The deep probe failed this round: the item stays posted, no cancellation.
        val blind = observe(w, attention = emptyList(), covered = emptySet())
        assertTrue(blind.cancelAttention.isEmpty())
        // And when coverage returns with the item gone, the cancellation lands then.
        val covered = observe(w, attention = emptyList(), covered = setOf("session:s1"))
        assertEquals(listOf("cp:p1"), covered.cancelAttention)
    }

    @Test
    fun suppressedItemIsNotPostedAndExistingNotificationCancels() {
        val w = watch()
        observe(w, attention = listOf(attention("cp:p1")))
        val taken = observe(w, attention = listOf(attention("cp:p1")), suppress = setOf("session:s1"))
        assertTrue(taken.postAttention.isEmpty())
        assertEquals(listOf("cp:p1"), taken.cancelAttention)
        // When the live surface lets go with the item still open, the poller owns it again.
        val back = observe(w, attention = listOf(attention("cp:p1")))
        assertEquals(listOf("cp:p1"), back.postAttention.map { it.key })
    }

    @Test
    fun runningToIdleFiresFinishedOnce() {
        val w = watch()
        observe(w, rows = listOf(row(running = true)))
        now += 60_000
        val done = observe(w, rows = listOf(row(running = false)))
        assertEquals(listOf("session:s1"), done.postFinished.map { it.key })
        // The episode is over: a second identical poll fires nothing.
        val again = observe(w, rows = listOf(row(running = false)))
        assertTrue(again.postFinished.isEmpty())
    }

    @Test
    fun finishedAcrossProcessDeathUsesPersistedRunningSet() {
        val w = watch()
        observe(w, rows = listOf(row(running = true)))
        val encoded = w.encode()

        // The process died and the reply finished meanwhile; the restart still reports it.
        now += 5 * 60_000
        val restored = watch()
        restored.restore(encoded)
        val done = observe(restored, rows = listOf(row(running = false, lastActiveAtMs = now - 60_000)))
        assertEquals(1, done.postFinished.size)
    }

    @Test
    fun staleFinishIsNotNews() {
        val w = watch()
        observe(w, rows = listOf(row(running = true)))
        val encoded = w.encode()
        // The watch was gone for days; whatever ended then is not a notification now.
        now += 3L * 24 * 60 * 60 * 1000
        val restored = watch()
        restored.restore(encoded)
        val late = observe(restored, rows = listOf(row(running = false, lastActiveAtMs = now - 2L * 24 * 60 * 60 * 1000)))
        assertTrue(late.postFinished.isEmpty())
    }

    @Test
    fun foregroundConsumesTransitionWithoutPosting() {
        val w = watch()
        observe(w, rows = listOf(row(running = true)))
        now += 30_000
        val seen = observe(w, rows = listOf(row(running = false)), notifyFinished = false)
        assertTrue(seen.postFinished.isEmpty())
        // And it does not fire late when the app backgrounds either.
        val later = observe(w, rows = listOf(row(running = false)), notifyFinished = true)
        assertTrue(later.postFinished.isEmpty())
    }

    @Test
    fun suppressedRunningSessionDoesNotPost() {
        val w = watch()
        observe(w, rows = listOf(row(running = true)))
        now += 30_000
        val done = observe(w, rows = listOf(row(running = false)), suppress = setOf("session:s1"))
        assertTrue(done.postFinished.isEmpty())
    }

    @Test
    fun vanishedRowsAreForgottenSilently() {
        val w = watch()
        observe(w, rows = listOf(row(running = true)))
        now += 30_000
        // The session fell out of the list window: no finished notification on a guess.
        val gone = observe(w, rows = emptyList())
        assertTrue(gone.postFinished.isEmpty())
    }

    @Test
    fun backoffLadderResetsOnActivity() {
        val w = watch()
        var outcome = observe(w)
        assertEquals(60_000L, outcome.delayMs)
        outcome = observe(w)
        assertEquals(120_000L, outcome.delayMs)
        outcome = observe(w)
        assertEquals(240_000L, outcome.delayMs)
        outcome = observe(w)
        assertEquals(300_000L, outcome.delayMs)
        outcome = observe(w)
        assertEquals(300_000L, outcome.delayMs)

        // Something running snaps the cadence back to the fast lane.
        outcome = observe(w, rows = listOf(row(running = true)))
        assertEquals(30_000L, outcome.delayMs)
    }

    @Test
    fun failedPollsBackOffWithoutForgetting() {
        val w = watch()
        observe(w, attention = listOf(attention("cp:p1")))
        assertEquals(60_000L, w.observeFailed())
        // The failure learnt nothing: the item is neither re-posted nor cancelled.
        val after = observe(w, attention = listOf(attention("cp:p1")))
        assertTrue(after.postAttention.isEmpty())
        assertTrue(after.cancelAttention.isEmpty())
    }

    @Test
    fun corruptMemoryRestoresToEmpty() {
        val w = watch()
        w.restore("not json at all")
        val outcome = observe(w, attention = listOf(attention("cp:p1")))
        assertEquals(1, outcome.postAttention.size)
    }

    @Test
    fun delayLadderMatchesSpec() {
        assertEquals(30_000L, AttentionWatch.delayFor(0))
        assertEquals(60_000L, AttentionWatch.delayFor(1))
        assertEquals(120_000L, AttentionWatch.delayFor(2))
        assertEquals(240_000L, AttentionWatch.delayFor(3))
        assertEquals(300_000L, AttentionWatch.delayFor(4))
        assertEquals(300_000L, AttentionWatch.delayFor(9))
    }

    @Test
    fun attentionKeysAreIndependent() {
        val w = watch()
        val two = observe(w, attention = listOf(attention("cp:p1"), attention("cp:p2", rowKey = "session:s2", source = "session:s2")))
        assertEquals(2, two.postAttention.size)
        // One of them settles; only its notification cancels.
        val one = observe(w, attention = listOf(attention("cp:p1")), covered = setOf("session:s1", "session:s2"))
        assertEquals(listOf("cp:p2"), one.cancelAttention)
        assertFalse(one.postAttention.isNotEmpty())
    }
}
