package app.frange.kit

import java.io.IOException

/**
 * Stream-drop recovery, pure so tests can pin it down. When the network drops out from
 * under a live reply (a Wi-Fi/LTE switch, a tunnel flap) the bridge keeps the turn
 * running; these constants decide how the client finds it again.
 */
object Reconnect {
    /** 1s, 2s, 4s, 8s, 8s, 8s — about half a minute of trying before the error surfaces. */
    val backoffMs = longArrayOf(1_000, 2_000, 4_000, 8_000, 8_000, 8_000)

    /**
     * Mid-run a thread can have nothing stored yet (ACP transcripts are written when the
     * turn ends): replacing then would wipe the bubbles already on screen. Only a finished
     * turn, or stored history that actually has rows, may replace the local transcript.
     */
    fun shouldReplaceTranscript(running: Boolean, messageCount: Int): Boolean = !running || messageCount > 0

    /**
     * True when a dead stream is the transport dying, never the bridge answering: HTTP
     * statuses and auth failures arrive as BridgeFailure, and a RunError the bridge sent
     * is an event, not an exception — neither belongs in a reconnect loop.
     */
    fun isTransportFailure(error: Throwable): Boolean {
        var current: Throwable? = error
        while (current != null) {
            if (current is IOException) return true
            current = current.cause
        }
        return false
    }
}
