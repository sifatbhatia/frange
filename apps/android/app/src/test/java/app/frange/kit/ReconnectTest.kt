package app.frange.kit

import java.io.EOFException
import java.io.IOException
import java.net.ConnectException
import java.net.SocketException
import java.net.SocketTimeoutException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class ReconnectTest {
    @Test
    fun backoffIsHalfAMinuteOfTrying() {
        assertEquals(longArrayOf(1_000, 2_000, 4_000, 8_000, 8_000, 8_000).toList(), Reconnect.backoffMs.toList())
    }

    @Test
    fun transcriptReplacedOnlyWithNewerHistory() {
        assertFalse(Reconnect.shouldReplaceTranscript(running = true, messageCount = 0))
        assertTrue(Reconnect.shouldReplaceTranscript(running = true, messageCount = 3))
        assertTrue(Reconnect.shouldReplaceTranscript(running = false, messageCount = 0))
    }

    @Test
    fun ioFailuresAreTransport() {
        assertTrue(Reconnect.isTransportFailure(SocketTimeoutException("timed out")))
        assertTrue(Reconnect.isTransportFailure(ConnectException("connection refused")))
        assertTrue(Reconnect.isTransportFailure(SocketException("Connection reset")))
        assertTrue(Reconnect.isTransportFailure(EOFException()))
        assertTrue(Reconnect.isTransportFailure(IOException("stream was reset")))
    }

    @Test
    fun wrappedTransportCounts() {
        assertTrue(Reconnect.isTransportFailure(RuntimeException(IOException("broken pipe"))))
    }

    @Test
    fun bridgeAnswersAreNotTransport() {
        assertFalse(Reconnect.isTransportFailure(Exception("HTTP 500")))
        assertFalse(Reconnect.isTransportFailure(IllegalStateException("bad json")))
        assertFalse(Reconnect.isTransportFailure(RuntimeException("unauthorized")))
    }
}
