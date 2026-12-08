package app.frange.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class RoomCadenceTest {
    private fun memberRow(seq: Long, id: String, speaker: String, text: String = "hello"): RoomTranscriptRow =
        RoomTranscriptRow(
            id = id,
            role = "assistant",
            content = text,
            seq = seq,
            speaker = RoomSpeaker(memberId = speaker, handle = speaker, displayName = speaker, colorIndex = 1),
        )

    private fun userRow(seq: Long, id: String, text: String = "hi"): RoomTranscriptRow =
        RoomTranscriptRow(id = id, role = "user", content = text, seq = seq)

    @Test
    fun historyAndScrollbackRenderInstantly() {
        val cadence = RoomCadenceQueue(reducedMotion = false)
        val initial = listOf(
            "m1" to memberRow(10, "m1", "producer"),
            "m2" to memberRow(12, "m2", "copywriter"),
        )
        cadence.markInitialOpen(initial)
        assertEquals(12L, cadence.openWatermarkSeq)
        assertFalse(cadence.hasPending)
        assertFalse(cadence.isHidden("m1"))
        assertFalse(cadence.isHidden("m2"))

        // Older scrollback renders instantly
        cadence.ingestHistory(listOf("m0" to memberRow(5, "m0", "strategist")))
        assertFalse(cadence.hasPending)
        assertFalse(cadence.isHidden("m0"))
    }

    @Test
    fun batchOfThreeLiveMemberRepliesRevealsSeriallyInSeqOrder() {
        val cadence = RoomCadenceQueue(reducedMotion = false)
        cadence.markInitialOpen(listOf("u1" to userRow(10, "u1")))

        // Out-of-order batch arriving together with a user row
        val enqueued = cadence.ingestLive(
            listOf(
                "u2" to userRow(11, "u2", "everyone weigh in"),
                "m3" to memberRow(14, "m3", "strategist", "Third"),
                "m1" to memberRow(12, "m1", "producer", "First"),
                "m2" to memberRow(13, "m2", "copywriter", "Second"),
            )
        )
        assertTrue(enqueued)
        assertFalse(cadence.isHidden("u2")) // user row is instant
        assertTrue(cadence.isHidden("m1"))
        assertTrue(cadence.isHidden("m2"))
        assertTrue(cadence.isHidden("m3"))
        assertEquals(3, cadence.pendingCount)

        // Head of queue drives typing indicator before reveal
        val typingBefore = cadence.typingIndicators(emptyList())
        assertEquals(1, typingBefore.size)
        assertEquals("producer is typing…", typingBefore[0].label)

        // Reveal serially in seq order: 12 -> 13 -> 14
        assertEquals("m1", cadence.revealNext()?.id)
        assertFalse(cadence.isHidden("m1"))
        assertTrue(cadence.isHidden("m2"))

        assertEquals("m2", cadence.revealNext()?.id)
        assertEquals("m3", cadence.revealNext()?.id)
        assertFalse(cadence.hasPending)
    }

    @Test
    fun typingIndicatorsReflectLivePresenceAndClearWhenPassed() {
        val cadence = RoomCadenceQueue(reducedMotion = false)
        val working = listOf(
            RoomPresenceEntry(
                memberId = "producer",
                status = "running",
                tool = "web_search",
                speaker = RoomSpeaker(memberId = "producer", displayName = "Producer", colorIndex = 2),
            ),
            RoomPresenceEntry(
                memberId = "builder",
                status = "stopping",
                speaker = RoomSpeaker(memberId = "builder", displayName = "Builder", colorIndex = 3),
            ),
        )
        val indicators = cadence.typingIndicators(working)
        assertEquals(1, indicators.size)
        assertEquals("Producer is typing · web_search…", indicators[0].label)

        // When member passes / settles silently, presence clears -> no phantom typing rows
        assertTrue(cadence.typingIndicators(emptyList()).isEmpty())
    }

    @Test
    fun reducedMotionSkipsStaggerAndRevealsInstantly() {
        val cadence = RoomCadenceQueue(reducedMotion = true)
        cadence.markInitialOpen(listOf("u1" to userRow(1, "u1")))
        val enqueued = cadence.ingestLive(listOf("m1" to memberRow(2, "m1", "producer")))
        assertFalse(enqueued)
        assertFalse(cadence.hasPending)
        assertFalse(cadence.isHidden("m1"))
    }
}
