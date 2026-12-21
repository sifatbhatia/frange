package app.frange.ui

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class BrowserLiveCardTest {

    @Test
    fun frameSeqParsesLiveFrameEtags() {
        assertEquals(42L, browserFrameSeq("\"bf-42\""))
        assertEquals(42L, browserFrameSeq("W/\"bf-42\""))
        assertEquals(-1L, browserFrameSeq(null))
        assertEquals(-1L, browserFrameSeq("\"other\""))
    }

    @Test
    fun longPollPathCarriesSequenceWaitAndWidth() {
        val path = browserLongPollPath("/api/browser/live/s/frame", 7, refresh = false, width = 960)
        assertTrue(path.contains("after=7"))
        assertTrue(path.contains("wait=1500"))
        assertTrue(path.contains("w=960"))
        assertFalse(path.contains("refresh=1"))
        val refresh = browserLongPollPath("/api/browser/live/s/frame?x=1", 0, refresh = true)
        assertTrue(refresh.contains("&after=0"))
        assertTrue(refresh.contains("refresh=1"))
    }

    @Test
    fun pollFloorBacksOffToTwoSecondsWithoutFrames() {
        assertEquals(EMPTY_FRAME_FLOOR_MS, browserPollFloorMs(gotFrame = false))
        assertEquals(2000L, browserPollFloorMs(gotFrame = false))
        assertEquals(MIN_POLL_GAP_MS, browserPollFloorMs(gotFrame = true))
    }

    @Test
    fun failureStreakTripsOnlyAtTheLimit() {
        assertFalse(browserFrameFailed(0))
        assertFalse(browserFrameFailed(FRAME_MISS_LIMIT - 1))
        assertTrue(browserFrameFailed(FRAME_MISS_LIMIT))
        assertTrue(browserFrameFailed(FRAME_MISS_LIMIT + 3))
    }

    @Test
    fun healthyLongPollIsSlowerThanTheMissThreshold() {
        // The server holds the long-poll for ~1.5s; anything answering empty faster than
        // LONG_POLL_HEALTHY_MS is a missing frame or a gateway that ignores wait.
        assertTrue(LONG_POLL_HEALTHY_MS < 1500L)
        assertTrue(LONG_POLL_HEALTHY_MS >= MIN_POLL_GAP_MS)
    }
}
