package app.frange

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.wrapContentHeight
import androidx.compose.material3.Text
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.ComposeView
import androidx.compose.ui.unit.dp
import app.frange.kit.ActivityContent
import app.frange.kit.BridgeJson
import app.frange.kit.BrowserLiveContent
import app.frange.kit.HistoryBuilder
import app.frange.ui.ActivityCardView
import app.frange.ui.BrowserLiveCard
import app.frange.ui.MarkdownView
import app.frange.ui.MessageMedia
import app.frange.ui.Theme
import com.lynx.tasm.behavior.Behavior
import com.lynx.tasm.behavior.LynxContext
import com.lynx.tasm.behavior.LynxProp
import com.lynx.tasm.behavior.ui.LynxUI
import com.lynx.tasm.event.LynxDetailEvent
import kotlin.math.ceil

internal object RichBehavior : Behavior("frange-rich") {
    override fun createUI(context: LynxContext) = LynxRichContent(context)
}

/** Reuse the native media pipeline and the locked WebCard; JS never receives a media token. */
internal class LynxRichContent(context: LynxContext) : LynxUI<ComposeView>(context) {
    private var content by mutableStateOf("")
    private var kind by mutableStateOf("")

    // Bumped per measurement, not per prop: a same-value prop write must not strand a pending
    // height. Only the newest measurement may emit; everything older is obsolete by construction.
    private var measureGeneration = 0
    private var lastReportedHeight = -1
    private var lastReportedSign = Int.MIN_VALUE
    private var destroyed = false

    @LynxProp(name = "payload")
    fun payload(value: String?) { content = value.orEmpty() }

    @LynxProp(name = "variant")
    fun variant(value: String?) { kind = value.orEmpty() }

    private fun emit(name: String, key: String, value: Any) {
        // Lynx adds event metadata to the supplied map during dispatch.
        lynxContext.eventEmitter.sendCustomEvent(LynxDetailEvent(sign, name, mutableMapOf(key to value)))
    }

    override fun createView(context: Context): ComposeView = ComposeView(context).apply {
        val copy: (String) -> Unit = {
            context.getSystemService(ClipboardManager::class.java).setPrimaryClip(ClipData.newPlainText("Interfrange", it))
        }
        setContent {
            // Measure natural content independently of the height Lynx allocated last frame.
            Column(
                Modifier.fillMaxWidth().wrapContentHeight(Alignment.Top, unbounded = true).onSizeChanged {
                    val dp = ceil(it.height / resources.displayMetrics.density).toInt()
                    measureGeneration += 1
                    val generation = measureGeneration
                    val uiSign = sign
                    post {
                        // Only the newest measurement emits: anything superseded while queued is
                        // obsolete, a recycled sign must not speak for its predecessor, and a
                        // duplicate height for the same sign would feed a measure/emit loop.
                        if (destroyed || !isAttachedToWindow) return@post
                        if (generation != measureGeneration || uiSign != sign) return@post
                        if (dp <= 0) return@post
                        if (dp == lastReportedHeight && uiSign == lastReportedSign) return@post
                        lastReportedHeight = dp
                        lastReportedSign = uiSign
                        emit("richsize", "height", dp)
                    }
                },
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                val value = content
                when (kind) {
                    "media" -> {
                        val split = remember(value) { HistoryBuilder.splitAttachmentRefs(value) }
                        MessageMedia(split.media)
                        for (name in split.files) if (split.media.none { it.name == name }) Text(name, style = Theme.monoLabel)
                    }
                    "card" -> {
                        val card = remember(value) { runCatching { BridgeJson.decodeFromString<ActivityContent>(value) }.getOrNull() }
                        if (card == null) Text("Unable to display this card.", color = Theme.error)
                        else ActivityCardView(card, { emit("richprompt", "text", it) }, copy)
                    }
                    "browser" -> {
                        val live = remember(value) { runCatching { BridgeJson.decodeFromString<BrowserLiveContent>(value) }.getOrNull() }
                        val client = remember { FrangeHostModule.pairedClient(context) }
                        if (live == null || client == null) Text("Live browser view requires the updated Android host.", color = Theme.textDim)
                        else BrowserLiveCard(live, client)
                    }
                    "markdown" -> MarkdownView(value, copy, Modifier.fillMaxWidth())
                }
            }
        }
    }

    override fun destroy() {
        destroyed = true
        view.disposeComposition()
        super.destroy()
    }
}
