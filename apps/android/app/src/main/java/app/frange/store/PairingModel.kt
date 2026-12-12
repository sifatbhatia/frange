package app.frange.store

import android.app.Application
import android.content.Context
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.frange.bridge.BridgeClient
import app.frange.bridge.BridgeFailure
import app.frange.kit.Pairing
import java.util.UUID
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

class PairingModel(app: Application) : AndroidViewModel(app) {
    private val prefs = app.getSharedPreferences("app.frange.settings", Context.MODE_PRIVATE)

    var host by mutableStateOf(prefs.getString("bridgeHost", "") ?: "")
    var token by mutableStateOf("")
    var link by mutableStateOf("")
    var error by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)
        private set
    var connection by mutableStateOf<UUID?>(null)
        private set
    var client by mutableStateOf<BridgeClient?>(null)
        private set

    init {
        val address = Pairing.normalizeBaseURL(host)
        val saved = TokenStore.load(app)
        if (address != null && !saved.isNullOrEmpty()) {
            setBridge(Pairing(address, saved))
        }
    }

    fun applyLink(text: String) {
        val parsed = Pairing.parse(text)
        if (parsed == null) {
            error = "This pairing link is missing a valid bridge address or token."
            return
        }
        host = parsed.baseURL
        token = parsed.token
        link = ""
        error = null
    }

    fun connect() {
        if (busy) return
        val address = Pairing.normalizeBaseURL(host)
        if (address == null) {
            error = "Enter a valid bridge address."
            return
        }
        val secret = token.trim()
        if (secret.isEmpty()) {
            error = "Enter the bridge token."
            return
        }
        busy = true
        error = null
        viewModelScope.launch {
            try {
                val testClient = BridgeClient(address, secret)
                testClient.health()
                testClient.bots()
                TokenStore.save(getApplication(), secret)
                host = address
                prefs.edit().putString("bridgeHost", host).apply()
                token = ""
                setBridge(Pairing(address, secret))
            } catch (e: CancellationException) {
                throw e
            } catch (e: Exception) {
                error = BridgeFailure.friendly(e, host)
            } finally {
                busy = false
            }
        }
    }

    /** Verify a replacement before changing the active or persisted pairing. */
    suspend fun changeAddress(input: String, replacement: String) {
        check(!busy) { "A connection check is already in progress. Try again." }
        val address = Pairing.normalizeBaseURL(input)
            ?: throw IllegalArgumentException("Enter a valid bridge address.")
        val currentConnection = connection
        check(client != null && currentConnection != null) {
            "The current pairing is no longer available."
        }
        val supplied = replacement.trim()
        val secret = supplied.ifEmpty {
            TokenStore.load(getApplication()).orEmpty().trim()
        }
        check(secret.isNotEmpty()) { "Enter the bridge token." }

        busy = true
        error = null
        try {
            val testClient = BridgeClient(address, secret)
            check(testClient.health().ok == true) { "The bridge is not healthy." }
            testClient.bots()
            check(connection == currentConnection) {
                "The connection changed while verifying. Try again."
            }
            if (supplied.isNotEmpty()) TokenStore.save(getApplication(), supplied)
            host = address
            prefs.edit().putString("bridgeHost", host).apply()
            token = ""
            setBridge(Pairing(address, secret))
        } catch (e: CancellationException) {
            throw e
        } finally {
            busy = false
        }
    }

    fun disconnect() {
        TokenStore.clear(getApplication())
        app.frange.kit.MediaFetcher.clear()
        client = null
        connection = null
        token = ""
        error = null
    }

    private fun setBridge(pairing: Pairing) {
        val id = UUID.randomUUID()
        app.frange.kit.MediaFetcher.configure(pairing.baseURL, pairing.token, getApplication())
        client = BridgeClient(pairing.baseURL, pairing.token) {
            viewModelScope.launch {
                if (connection != id) return@launch
                disconnect()
                error = "Your pairing has expired. Enter the bridge token again."
            }
        }
        connection = id
    }
}
