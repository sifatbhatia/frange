package app.frange

import android.content.Context
import android.content.Intent
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import app.frange.bridge.BridgeClient
import app.frange.kit.MediaFetcher
import app.frange.store.TokenStore
import com.lynx.jsbridge.LynxMethod
import com.lynx.jsbridge.LynxModule
import com.lynx.react.bridge.Callback
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Native services for the Lynx bundle: persistent key/value storage (encrypted with the
 * same Android Keystore AES-GCM scheme the Compose app uses for its pairing token, under
 * a `lynx.` key prefix) and the pairing-code scanner.
 */
class FrangeHostModule(context: Context) : LynxModule(context) {
    companion object {
        private const val KEY_ALIAS = "app.frange.bridge.token"
        private const val PREFS = "app.frange.secure"
        private const val PREFIX = "lynx."
        private const val TOKEN = "interfrange.bridge.token"
        private const val URL = "interfrange.bridge.url"
        private fun settings(context: Context) =
            context.getSharedPreferences("app.frange.settings", Context.MODE_PRIVATE)

        /** A client built from the shared pairing, for native surfaces inside the Lynx
        shell. Credentials never cross into JS. */
        internal fun pairedClient(context: Context): BridgeClient? {
            val host = stored(context, URL) ?: return null
            val token = TokenStore.load(context) ?: return null
            return BridgeClient(host, token)
        }

        internal fun configureMedia(context: Context) {
            val host = stored(context, URL) ?: return MediaFetcher.clear()
            val token = TokenStore.load(context) ?: return MediaFetcher.clear()
            MediaFetcher.configure(host, token, context)
        }

        // Upgrade the standalone Lynx pairing once. A later disconnect must not
        // resurrect the old credentials on the next launch.
        fun sharePairing(context: Context) {
            val prefs = settings(context)
            if (prefs.getBoolean("lynxSharedPairing", false)) return
            val host = legacy(context, URL)
            val token = legacy(context, TOKEN)
            if (host != null && token != null && TokenStore.load(context) == null) {
                TokenStore.save(context, token)
                prefs.edit().putString("bridgeHost", host).apply()
            }
            prefs.edit().putBoolean("lynxSharedPairing", true).apply()
        }

        /** Set by scanPairingCode, consumed by QRScanActivity; one scan at a time. */
        @Volatile
        var pendingScan: ((String?) -> Unit)? = null

        private fun secretKey(): SecretKey {
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            (store.getEntry(KEY_ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
            val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
            generator.init(
                KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256)
                    .build()
            )
            return generator.generateKey()
        }

        private fun encrypt(value: String): String {
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.ENCRYPT_MODE, secretKey())
            val encrypted = cipher.doFinal(value.toByteArray(Charsets.UTF_8))
            return Base64.encodeToString(cipher.iv + encrypted, Base64.NO_WRAP)
        }

        private fun decrypt(saved: String): String? = try {
            val raw = Base64.decode(saved, Base64.NO_WRAP)
            val cipher = Cipher.getInstance("AES/GCM/NoPadding")
            cipher.init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, raw, 0, 12))
            String(cipher.doFinal(raw, 12, raw.size - 12), Charsets.UTF_8)
        } catch (_: Exception) {
            null
        }

        fun finishScan(text: String?) {
            val pending = pendingScan
            pendingScan = null
            pending?.invoke(text)
        }

        private fun legacy(context: Context, key: String): String? =
            context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
                .getString(PREFIX + key, null)?.let { decrypt(it) }

        internal fun stored(context: Context, key: String): String? = when (key) {
            "frange.appearance" -> settings(context).getString(key, "dark")
            TOKEN -> TokenStore.load(context)
            URL -> settings(context).getString("bridgeHost", null)
            else -> legacy(context, key)
        }
    }

    private val appContext: Context = context.applicationContext

    @LynxMethod
    fun getItem(key: String): String? = stored(appContext, key)

    @LynxMethod
    fun openTerminal(threadId: String) {
        appContext.startActivity(Intent(appContext, LynxTerminalActivity::class.java)
            .putExtra("threadId", threadId).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }

    @LynxMethod
    fun pickAttachment(source: String, remaining: Int, done: Callback) {
        android.os.Handler(android.os.Looper.getMainLooper()).post {
            LynxUiActivity.foreground.get()?.attachments?.pick(source, remaining, done)
                ?: done.invoke("""{"error":"Return to chat to attach files."}""")
        }
    }

    @LynxMethod
    fun modelPickerVisible(visible: Boolean) {
        android.os.Handler(android.os.Looper.getMainLooper()).post {
            LynxUiActivity.foreground.get()?.pickerBack?.isEnabled = visible
        }
    }

    @LynxMethod
    fun openWorkspace(route: String, destination: String, draft: String) {
        appContext.startActivity(Intent(appContext, MainActivity::class.java)
            .putExtra("lynxRoute", route)
            .putExtra("lynxDestination", destination)
            .putExtra("lynxDraft", draft)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_NO_ANIMATION))
    }

    @LynxMethod
    fun setItem(key: String, value: String) {
        if (key == "frange.appearance") {
            settings(appContext).edit().putString(key, value).apply()
            return
        }
        if (key == TOKEN) {
            TokenStore.save(appContext, value)
            return configureMedia(appContext)
        }
        if (key == URL) {
            settings(appContext).edit().putString("bridgeHost", value).apply()
            configureMedia(appContext)
            RunService.sync(appContext)
            return
        }
        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(PREFIX + key, encrypt(value))
            .apply()
    }

    @LynxMethod
    fun removeItem(key: String) {
        if (key == TOKEN || key == URL) MediaFetcher.clear()
        if (key == TOKEN) TokenStore.clear(appContext)
        if (key == URL) settings(appContext).edit().remove("bridgeHost").apply()
        if (key == TOKEN || key == URL) RunService.sync(appContext)
        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .remove(PREFIX + key)
            .apply()
    }

    @LynxMethod
    fun copyText(text: String) {
        android.os.Handler(android.os.Looper.getMainLooper()).post {
            val clipboard = appContext.getSystemService(Context.CLIPBOARD_SERVICE) as android.content.ClipboardManager
            clipboard.setPrimaryClip(android.content.ClipData.newPlainText("Interfrange", text))
        }
    }

    @LynxMethod
    fun scanPairingCode(callback: Callback) {
        if (pendingScan != null) {
            callback.invoke(null)
            return
        }
        pendingScan = { text ->
            try {
                callback.invoke(text)
            } catch (_: Exception) {
                // The JS side may be gone by the time the scanner returns.
            }
        }
        val intent = Intent(appContext, QRScanActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        appContext.startActivity(intent)
    }
}
