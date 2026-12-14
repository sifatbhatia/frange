package app.frange

import android.content.Context
import android.content.Intent
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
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
    }

    private val appContext: Context = context.applicationContext

    @LynxMethod
    fun getItem(key: String): String? {
        val saved = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(PREFIX + key, null) ?: return null
        return decrypt(saved)
    }

    @LynxMethod
    fun setItem(key: String, value: String) {
        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(PREFIX + key, encrypt(value))
            .apply()
    }

    @LynxMethod
    fun removeItem(key: String) {
        appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .remove(PREFIX + key)
            .apply()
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
