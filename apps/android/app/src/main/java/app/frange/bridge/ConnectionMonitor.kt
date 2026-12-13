package app.frange.bridge

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

enum class Connection { Connected, Offline, Reconnecting }

/**
 * The one answer to "can the phone reach the PC right now": a quiet /health poll every
 * ten seconds while the app is in front, plus whatever the stream-recovery logic knows.
 * Nothing surfaces while Connected — calm by default.
 */
class ConnectionMonitor(private val client: BridgeClient, private val scope: CoroutineScope) {
    var state by mutableStateOf(Connection.Connected)
        private set

    private var reachable: Boolean? = null
    private var reconnecting = false
    private var pollJob: Job? = null

    init {
        client.reachability = { ok -> noteReachable(ok) }
        setForeground(true)
    }

    private fun recompute() {
        state = when {
            reconnecting -> Connection.Reconnecting
            reachable == false -> Connection.Offline
            else -> Connection.Connected
        }
    }

    fun noteReachable(ok: Boolean) {
        reachable = ok
        recompute()
    }

    /** Set by the stream-recovery logic while it retries; its outcome decides what follows. */
    fun setReconnecting(on: Boolean) {
        reconnecting = on
        recompute()
    }

    fun setForeground(foreground: Boolean) {
        if (foreground) {
            if (pollJob?.isActive == true) return
            pollJob = scope.launch {
                while (true) {
                    poll()
                    delay(10_000)
                }
            }
        } else {
            pollJob?.cancel()
            pollJob = null
        }
    }

    /** An immediate check — on app resume, or when a request just failed. */
    fun pollNow() {
        scope.launch { poll() }
    }

    /** Stop polling and detach from the client; called from ChatModel.dispose. */
    fun dispose() {
        pollJob?.cancel()
        pollJob = null
        client.reachability = null
    }

    private suspend fun poll() {
        val ok = try {
            client.health()
            true
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            false
        }
        noteReachable(ok)
    }
}
