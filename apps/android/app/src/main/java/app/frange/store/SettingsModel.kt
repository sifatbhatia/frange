package app.frange.store

import android.app.Application
import android.content.Context
import android.media.AudioAttributes
import android.media.SoundPool
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import app.frange.RunService
import app.frange.mobile.R

class SettingsModel(app: Application) : AndroidViewModel(app) {
    val appContext: Context = app.applicationContext

    enum class Sound(val res: Int) {
        Send(R.raw.send), Receive(R.raw.receive), Done(R.raw.done), Error(R.raw.error),
        NewChat(R.raw.newchat), Model(R.raw.model), Steer(R.raw.steer), Stop(R.raw.stop),
        Copy(R.raw.copy), Bot(R.raw.bot), Connected(R.raw.connected), Lost(R.raw.lost),
        Attention(R.raw.attention),
    }

    private val prefs = app.getSharedPreferences("app.frange.settings", Context.MODE_PRIVATE)

    private val soundsState = mutableStateOf(prefs.getBoolean("frangeSounds", true))
    var sounds: Boolean
        get() = soundsState.value
        set(value) {
            soundsState.value = value
            prefs.edit().putBoolean("frangeSounds", value).apply()
        }

    private val notificationsState = mutableStateOf(prefs.getBoolean("frangeNotifications", true))
    var notifications: Boolean
        get() = notificationsState.value
        set(value) {
            notificationsState.value = value
            prefs.edit().putBoolean("frangeNotifications", value).apply()
        }

    private val attentionNotificationsState = mutableStateOf(
        prefs.getBoolean(RunService.PREF_ATTENTION_NOTIFICATIONS, false)
    )

    /** The opt-in background poll. Off by default because it keeps a foreground service alive. */
    var attentionNotifications: Boolean
        get() = attentionNotificationsState.value
        set(value) {
            attentionNotificationsState.value = value
            prefs.edit().putBoolean(RunService.PREF_ATTENTION_NOTIFICATIONS, value).apply()
            RunService.sync(appContext)
        }

    private val experimentalUiState = mutableStateOf(
        prefs.getBoolean("frangeExperimentalUi", false),
    )

    /** Opt-in shell. Classic remains the default and keeps the existing workspace root. */
    var experimentalUi: Boolean
        get() = experimentalUiState.value
        set(value) {
            experimentalUiState.value = value
            prefs.edit().putBoolean("frangeExperimentalUi", value).apply()
        }

    /** Set by the UI to trigger haptics (send, prompts). */
    var haptic: () -> Unit = {}

    private val pool = SoundPool.Builder()
        .setMaxStreams(6)
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_ASSISTANCE_SONIFICATION)
                .build()
        )
        .build()
    private val ids = mutableMapOf<Sound, Int>()

    fun play(sound: Sound, volume: Float = 0.3f) {
        if (!sounds) return
        val id = ids.getOrPut(sound) { pool.load(getApplication(), sound.res, 1) }
        pool.play(id, volume, volume, 1, 0, 1f)
    }

    fun hapticFeedback() = haptic()

    override fun onCleared() {
        pool.release()
    }
}
