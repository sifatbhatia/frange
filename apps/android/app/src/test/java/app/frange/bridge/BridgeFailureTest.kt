package app.frange.bridge

import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class BridgeFailureTest {
    private val host = "siftion-xps.tailbcec46.ts.net:8787"

    @Test
    fun unknownHostNamesTheHost() {
        val message = BridgeFailure.friendly(UnknownHostException(host), host)
        assertEquals(
            "Couldn’t find $host. If it’s a Tailscale name, check Tailscale is on, or use the PC’s 100.x address.",
            message,
        )
    }

    @Test
    fun connectionRefusedSaysBridgeIsDown() {
        val refused = ConnectException("Failed to connect to $host: Connection refused")
        assertEquals(
            "$host answered, but the bridge isn’t running there. Start Interfrange on the PC or run pnpm start.",
            BridgeFailure.friendly(refused, host),
        )
        val errno = ConnectException("connect ECONNREFUSED 100.75.214.66:8787")
        assertTrue(BridgeFailure.friendly(errno, host).startsWith("$host answered, but the bridge isn’t running"))
    }

    @Test
    fun timeoutAndUnreachableKeepTheNetworkHint() {
        val expected =
            "Couldn’t reach the bridge. Check that it’s running and that this device is on the same network or connected to Tailscale."
        assertEquals(expected, BridgeFailure.friendly(SocketTimeoutException("timeout"), host))
        assertEquals(expected, BridgeFailure.friendly(ConnectException("No route to host"), host))
        assertEquals(expected, BridgeFailure.friendly(java.io.IOException("Network is unreachable"), host))
    }
}
