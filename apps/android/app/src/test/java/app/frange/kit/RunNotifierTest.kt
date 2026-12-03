package app.frange.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNotSame
import org.junit.Assert.assertSame
import org.junit.Test

class RunNotifierTest {
    private fun reset() = RunNotifier.clear()

    @Test
    fun duplicateUpdatesAreDeduped() {
        reset()
        RunNotifier.begin("t1", "Title", "session:s1", startedAt = 1000)
        val initial = RunNotifier.state.value
        RunNotifier.update(RunNotifier.Phase.Thinking)
        assertSame(initial, RunNotifier.state.value)

        RunNotifier.update(RunNotifier.Phase.Tool, "terminal")
        assertNotSame(initial, RunNotifier.state.value)
        assertEquals("Running terminal", RunNotifier.state.value?.phaseText)
    }

    @Test
    fun phaseWordingMatchesWidget() {
        reset()
        RunNotifier.begin("t1", "Title", null, startedAt = 1000)
        RunNotifier.update(RunNotifier.Phase.Tool)
        assertEquals("Running a tool", RunNotifier.state.value?.phaseText)
        RunNotifier.update(RunNotifier.Phase.Approval)
        assertEquals("Needs your approval", RunNotifier.state.value?.phaseText)
        RunNotifier.update(RunNotifier.Phase.Question)
        assertEquals("Has a question", RunNotifier.state.value?.phaseText)
        RunNotifier.end(RunNotifier.Phase.Failed, "broken")
        assertEquals("Error — broken", RunNotifier.state.value?.phaseText)
    }

    @Test
    fun endFreezesTimeAndClearsStopHandler() {
        reset()
        RunNotifier.begin("t1", "Title", null, startedAt = 1000)
        var stopped: String? = null
        RunNotifier.stopHandler = { stopped = it }
        RunNotifier.requestStop()
        assertEquals("t1", stopped)

        RunNotifier.end(RunNotifier.Phase.Done, replyPreview = "reply")
        val ended = RunNotifier.state.value
        assertNotNull(ended?.endedAt)
        assertEquals("reply", ended?.replyPreview)
        RunNotifier.requestStop()
        assertEquals("t1", stopped)
    }

    @Test
    fun renameUpdatesTitleOnlyOnce() {
        reset()
        RunNotifier.begin("t1", "Old", null, startedAt = 1000)
        RunNotifier.rename("New")
        val updated = RunNotifier.state.value
        assertEquals("New", updated?.title)
        RunNotifier.rename("New")
        assertSame(updated, RunNotifier.state.value)
    }
}
