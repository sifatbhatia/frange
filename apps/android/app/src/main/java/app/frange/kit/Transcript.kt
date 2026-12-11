package app.frange.kit

import java.util.UUID

data class ChatItem(val id: String, var content: Content) {
    sealed interface Content {
        /** reactions: emoji on the message (Hermes's react_to_message), one per author.
         *  files: names of attachments that no longer exist anywhere (dead badges).
         *  media: attachments that really render — a bridge `frange-media:` ref from history,
         *  or a `local-` ref seeded into MediaFetcher at send time. */
        data class User(
            val text: String,
            val files: List<String>,
            val reactions: List<String> = emptyList(),
            val media: List<MediaRef> = emptyList(),
        ) : Content
        data class Assistant(val text: String, val streaming: Boolean) : Content
        data class WorkItem(val work: Work) : Content
        data class Note(val text: String, val isError: Boolean) : Content
        data class PromptItem(val prompt: Prompt) : Content
        data class ActivityItem(val content: ActivityContent) : Content
        data class BrowserLiveItem(val content: BrowserLiveContent) : Content
        /** A gateway-injected machinery notice (process completion, cron wake…): one dim line
         * that expands to the raw payload. Never something the user typed. */
        data class SystemItem(val summary: String, val detail: String) : Content
    }

    companion object {
        fun of(content: Content, id: String = UUID.randomUUID().toString()) = ChatItem(id, content)
    }
}

data class Work(val startedAt: Double? = null) {
    data class Entry(
        val id: String,
        val kind: Kind,
        var text: String = "",
        var result: String? = null,
        var done: Boolean = false,
        /** The output exists on the bridge but was not sent with the history. */
        var pending: Boolean = false,
    ) {
        sealed interface Kind {
            data object Reasoning : Kind
            data class Tool(val name: String) : Kind
        }

        companion object {
            fun tool(id: String, name: String, args: String = "", done: Boolean = false): Entry {
                val displayName = if (name.startsWith("hermes_")) name.substring(7) else name
                return Entry(id = id, kind = Kind.Tool(if (displayName == "delegated_agent") "Delegated agent" else displayName), text = args, done = done)
            }

            fun reasoning() = Entry(id = UUID.randomUUID().toString(), kind = Kind.Reasoning)
        }
    }

    val entries: MutableList<Entry> = mutableListOf()
    var live: Boolean = true
        private set
    var duration: Int? = null
        private set
    var liveStatus: String? = null

    val label: String
        get() {
            if (live) return liveStatus?.takeIf { it.isNotBlank() } ?: KAOMOJI_FRAMES[0]
            val tools = entries.count { it.kind is Entry.Kind.Tool }
            duration?.let { return "${if (tools == 0) "Thought" else "Worked"} for ${formatDuration(it)}" }
            return when (tools) {
                0 -> "Thought"
                1 -> "Used 1 tool"
                else -> "Used $tools tools"
            }
        }

    fun finish(at: Double?) {
        if (!live) return
        live = false
        liveStatus = null
        val s = startedAt
        if (s != null && at != null) {
            duration = maxOf(1, kotlin.math.round(at - s).toInt())
        }
    }

    fun deepCopy(): Work {
        val copy = Work(startedAt)
        copy.entries.addAll(entries.map { it.copy() })
        copy.live = live
        copy.duration = duration
        copy.liveStatus = liveStatus
        return copy
    }

    companion object {
        val KAOMOJI_FRAMES: List<String> = listOf(
            "(ᵔ_ᵔ) reasoning…",
            "(¬‿¬) scheming politely…",
            "(•‿•) consulting the void…",
            "(◔_◔) squinting at the pixels…",
            "(•̀ᴗ•́)و flexing both brain cells…",
            "(°_°) pretending to know what's going on…",
            "( ˙꒳˙ ) connecting questionable dots…",
            "(ง •̀_•́)ง overthinking professionally…",
            "( ˘▾˘ ) brewing a hot take…",
            "(◉_◉) staring intensely at tokens…",
            "(☞ﾟヮﾟ)☞ cooking something up…",
            "(¬_¬\") reading the fine print…",
            "(✧ω✧) having an idea (dangerous)…",
            "( •_•)>⌐■-■ locking in…",
            "(⌐■_■) locked in…",
            "(づ｡◕‿‿◕｡)づ herding electrons…",
            "(；一_一) double-checking my own math…",
            "(´･_･`) asking the rubber duck…",
            "(╯°□°)╯︵ ┻━┻ debugging reality…",
            "┬─┬ノ( º _ ºノ) putting the table back…",
        )

        fun kaomojiForTool(rawName: String): String {
            val name = rawName.removePrefix("hermes_")
            return when (name) {
                "read_file", "search_files", "skill_view", "skills_list" -> "(◔_◔) snooping through files…"
                "terminal", "execute_code" -> "(°_°) poking the terminal…"
                "patch", "write_file" -> "(•̀ᴗ•́)و performing code surgery…"
                "web_search", "web_extract" -> "(•‿•) scouring the internet…"
                "browser_exec", "browser_navigate", "browser_click", "browser_snapshot" -> "(◉_◉) clicking around in the dark…"
                "media_watch", "vision_analyze", "video_analyze" -> "(✧ω✧) watching closely…"
                "image_generate" -> "(ง •̀_•́)ง painting with math…"
                "delegated_agent", "delegate_task" -> "(¬‿¬) delegating the hard part…"
                else -> "(ᵔ_ᵔ) ${name.replace('_', ' ')}…"
            }
        }

        fun formatDuration(seconds: Int): String {
            if (seconds < 60) return if (seconds == 1) "1 second" else "$seconds seconds"
            val minutes = seconds / 60
            val rest = seconds % 60
            val head = if (minutes == 1) "1 minute" else "$minutes minutes"
            return if (rest == 0) head else "$head $rest s"
        }
    }
}

data class Prompt(
    val kind: Kind,
    val promptId: String,
    val generation: Int?,
    val question: String,
    val detail: String,
    val choices: List<Choice>,
    var answer: String? = null,
) {
    enum class Kind(val raw: String) {
        Approval("approval"), Clarify("clarify");

        companion object {
            fun of(raw: String) = entries.firstOrNull { it.raw == raw }
        }
    }

    data class Choice(val label: String, val value: String) {
        val id: String get() = value
    }

    val isOpen: Boolean get() = answer == null

    companion object {
        fun parse(kind: Kind, json: String): Prompt? {
            val args = try {
                BridgeJson.parseToJsonElement(json).obj ?: return null
            } catch (_: Exception) {
                return null
            }
            val id = args["promptId"].str ?: args["prompt_id"].str ?: args["request_id"].str
            if (id.isNullOrEmpty()) return null
            val generation = args["execution_generation"].num?.toInt()
            return when (kind) {
                Kind.Approval -> {
                    val question = args["description"].str?.takeIf { it.isNotEmpty() }
                        ?: "Hermes wants to run something"
                    val detail = args["command"].str ?: args["path"].str
                        ?: args["host"].str ?: args["label"].str ?: ""
                    val offered = args["choices"].arr?.mapNotNull { it.str } ?: listOf("once", "deny")
                    val known = listOf(
                        Choice("Allow once", "once"),
                        Choice("Allow for this session", "session"),
                        Choice("Always allow", "always"),
                        Choice("Deny", "deny"),
                    )
                    Prompt(kind, id, generation, question, detail, known.filter { it.value in offered })
                }
                Kind.Clarify -> {
                    val question = args["question"].str ?: "Hermes has a question"
                    val raw = args["choices"].arr?.mapNotNull { it.str }
                        ?: args["questions"].arr?.firstOrNull()?.get("choices")?.arr?.mapNotNull { it.str }
                        ?: emptyList()
                    Prompt(kind, id, generation, question, "", raw.map { Choice(it, it) })
                }
            }
        }
    }
}

class Transcript(initial: List<ChatItem> = emptyList()) {
    private val _items: MutableList<ChatItem> = initial.toMutableList()
    val items: List<ChatItem> get() = _items
    var isRunning: Boolean = false
        private set
    var heardReply: Boolean = false
        private set

    /** Called once after each public mutation; used by Compose state. */
    var onChange: (() -> Unit)? = null

    private var currentWork: String? = null
    private var thoughtIndex: Int? = null
    private val tools = mutableMapOf<String, String>()
    private val pendingPrompts = mutableMapOf<String, PendingPrompt>()

    private class PendingPrompt(val kind: Prompt.Kind, var args: String = "")

    fun appendUser(text: String, files: List<String> = emptyList(), media: List<MediaRef> = emptyList()): String {
        val item = ChatItem.of(ChatItem.Content.User(text, files, media = media))
        _items.add(item)
        onChange?.invoke()
        return item.id
    }

    fun removeUser(id: String) {
        _items.removeAll { it.id == id && it.content is ChatItem.Content.User }
        onChange?.invoke()
    }

    fun appendNote(text: String, isError: Boolean = false) {
        _items.add(ChatItem.of(ChatItem.Content.Note(text, isError)))
        onChange?.invoke()
    }

    fun beginRun(at: Double) {
        if (isRunning) return
        isRunning = true
        heardReply = false
        ensureWork(at)
        onChange?.invoke()
    }

    fun endRun(at: Double) {
        closeWork(at)
        for (index in _items.indices) {
            val content = _items[index].content
            if (content is ChatItem.Content.Assistant && content.streaming) {
                _items[index] = _items[index].copy(content = content.copy(streaming = false))
            }
        }
        pendingPrompts.clear()
        tools.clear()
        isRunning = false
        onChange?.invoke()
    }

    fun settlePrompt(id: String, answer: String) {
        val index = _items.indexOfLast {
            (it.content as? ChatItem.Content.PromptItem)?.prompt?.promptId == id
        }
        if (index < 0) return
        val prompt = (_items[index].content as? ChatItem.Content.PromptItem)?.prompt ?: return
        if (!prompt.isOpen) return
        _items[index] = _items[index].copy(
            content = ChatItem.Content.PromptItem(prompt.copy(answer = answer))
        )
        onChange?.invoke()
    }

    /** The Hermes row id behind a history item id (`h-<rowId>`, with `-r`/`-p<n>` pieces), or null. */
    private fun rowIdOf(id: String): Long? {
        if (!id.startsWith("h-")) return null
        val digits = id.substring(2).takeWhile { it.isDigit() }
        return digits.toLongOrNull()
    }

    /** Hermes reacted to a message. History items carry their row id in the item id, so an exact
     * match paints the very message Hermes chose — even one far back. A reaction to the message
     * that triggered the live turn belongs to a row newer than anything history loaded: those
     * fall back to the latest visible message of that role. A row id inside the loaded range but
     * not in view means the target scrolled out of the window — painting a stranger is worse than
     * painting nothing. */
    private fun applyReaction(value: kotlinx.serialization.json.JsonElement?) {
        val emojis = value["reactions"].arr?.mapNotNull { it["emoji"].str?.takeIf { e -> e.isNotBlank() } }.orEmpty()
        val rowId = value["rowId"].num?.toLong()
        val role = value["role"].str ?: "user"
        var index = rowId?.let { target -> _items.indexOfFirst { rowIdOf(it.id) == target } } ?: -1
        if (index < 0) {
            val maxRowInView = _items.mapNotNull { rowIdOf(it.id) }.maxOrNull()
            val liveTarget = rowId == null || maxRowInView == null || rowId > maxRowInView
            if (!liveTarget) return
            index = when (role) {
                "assistant" -> _items.indexOfLast { it.content is ChatItem.Content.Assistant }
                else -> _items.indexOfLast { it.content is ChatItem.Content.User }
            }
        }
        if (index < 0) return
        when (val content = _items[index].content) {
            is ChatItem.Content.User ->
                _items[index] = _items[index].copy(content = content.copy(reactions = emojis))
            else -> Unit  // only user messages paint reactions today
        }
    }

    fun apply(event: RunEvent, at: Double) {
        when (event) {
            RunEvent.RunStarted -> beginRun(at)
            RunEvent.RunFinished -> endRun(at)
            is RunEvent.RunError -> {
                endRun(at)
                appendNote(event.message, isError = true)
            }
            is RunEvent.TextStart -> {
                closeWork(at)
                if (indexOf(event.id) == null) {
                    _items.add(ChatItem.of(ChatItem.Content.Assistant("", streaming = true), id = event.id))
                }
            }
            is RunEvent.TextDelta -> {
                if (event.delta.isEmpty()) return
                closeWork(at)
                val index = indexOf(event.id)
                val content = index?.let { _items[it].content }
                if (index != null && content is ChatItem.Content.Assistant) {
                    _items[index] = _items[index].copy(
                        content = content.copy(text = content.text + event.delta)
                    )
                    heardReply = true
                }
            }
            is RunEvent.TextEnd -> {
                val index = indexOf(event.id)
                val content = index?.let { _items[it].content }
                if (index != null && content is ChatItem.Content.Assistant) {
                    _items[index] = _items[index].copy(content = content.copy(streaming = false))
                }
            }
            RunEvent.ReasoningStart -> thoughtIndex = appendWork(Work.Entry.reasoning(), at)
            is RunEvent.ReasoningDelta -> {
                if (thoughtIndex == null) thoughtIndex = appendWork(Work.Entry.reasoning(), at)
                val id = currentWork
                val ti = thoughtIndex
                if (id != null && ti != null) {
                    updateWork(id) { it.entries[ti].text += event.delta }
                }
            }
            RunEvent.ReasoningEnd -> thoughtIndex = null
            is RunEvent.ToolStart -> {
                if (event.name.startsWith("hermes_prompt_")) {
                    Prompt.Kind.of(event.name.substring("hermes_prompt_".length))?.let {
                        pendingPrompts[event.id] = PendingPrompt(it)
                    }
                    return
                }
                thoughtIndex = null
                appendWork(Work.Entry.tool(id = event.id, name = event.name), at)
                val wid = currentWork ?: return
                tools[event.id] = wid
                updateWork(wid) { it.liveStatus = Work.kaomojiForTool(event.name) }
            }
            is RunEvent.ToolArgs -> {
                val pending = pendingPrompts[event.id]
                if (pending != null) pending.args += event.delta
                else updateTool(event.id) { it.text += event.delta }
            }
            is RunEvent.ToolEnd -> {
                val pending = pendingPrompts.remove(event.id)
                if (pending != null) {
                    val prompt = Prompt.parse(pending.kind, pending.args)
                    if (prompt != null) {
                        closeWork(at)
                        _items.add(ChatItem.of(ChatItem.Content.PromptItem(prompt)))
                    }
                }
            }
            is RunEvent.ToolResult -> updateTool(event.id) {
                it.result = event.content
                it.done = true
            }
            is RunEvent.Activity -> {
                closeWork(at)
                val item = ChatItem.of(ChatItem.Content.ActivityItem(event.content), id = event.id)
                val index = indexOf(event.id)
                if (index != null) _items[index] = item else _items.add(item)
            }
            is RunEvent.BrowserLive -> {
                val item = ChatItem.of(ChatItem.Content.BrowserLiveItem(event.content), id = event.id)
                val index = indexOf(event.id)
                if (index != null) _items[index] = item else _items.add(item)
            }
            is RunEvent.Custom -> {
                if (event.name == "hermes.thinking") {
                    val status = event.value["text"].str?.trim().orEmpty()
                    val wid = ensureWork(at)
                    updateWork(wid) { it.liveStatus = status.ifEmpty { null } }
                }
                if (event.name == "hermes.request.settled") {
                    event.value["promptId"].str?.let { settlePrompt(it, "handled on another device") }
                }
                if (event.name == "hermes.reaction") applyReaction(event.value)
                if (event.name == "hermes.system") {
                    // An adopted automation turn paints its machinery notice ahead of the reply,
                    // same as the history read does.
                    val summary = event.value["summary"].str?.takeIf { it.isNotBlank() } ?: "Background notice"
                    val detail = event.value["detail"].str ?: ""
                    closeWork(at)
                    _items.add(ChatItem.of(ChatItem.Content.SystemItem(summary, detail)))
                }
            }
            RunEvent.Unknown -> Unit
        }
        onChange?.invoke()
    }

    private fun indexOf(id: String): Int? = _items.indexOfLast { it.id == id }.takeIf { it >= 0 }

    private fun ensureWork(at: Double): String {
        currentWork?.let { return it }
        val item = ChatItem.of(ChatItem.Content.WorkItem(Work(startedAt = at)))
        val last = _items.lastOrNull()?.content
        if (last is ChatItem.Content.Assistant && last.text.isEmpty() && last.streaming) {
            _items.add(_items.size - 1, item)
        } else {
            _items.add(item)
        }
        currentWork = item.id
        return item.id
    }

    private fun closeWork(at: Double) {
        val id = currentWork
        if (id != null) {
            val index = indexOf(id)
            val content = index?.let { _items[it].content }
            if (index != null && content is ChatItem.Content.WorkItem) {
                if (content.work.entries.isEmpty()) {
                    _items.removeAt(index)
                } else {
                    val finished = content.work.deepCopy().apply { finish(at) }
                    _items[index] = _items[index].copy(content = ChatItem.Content.WorkItem(finished))
                }
            }
        }
        currentWork = null
        thoughtIndex = null
    }

    private fun appendWork(entry: Work.Entry, at: Double): Int {
        val id = ensureWork(at)
        var position = 0
        updateWork(id) {
            position = it.entries.size
            it.entries.add(entry)
        }
        return position
    }

    private fun updateWork(id: String, update: (Work) -> Unit) {
        val index = indexOf(id) ?: return
        val content = _items[index].content
        if (content !is ChatItem.Content.WorkItem) return
        val work = content.work.deepCopy()
        update(work)
        _items[index] = _items[index].copy(content = ChatItem.Content.WorkItem(work))
    }

    private fun updateTool(id: String, update: (Work.Entry) -> Unit) {
        val workID = tools[id] ?: return
        updateWork(workID) { work ->
            val index = work.entries.indexOfLast { it.id == id }
            if (index >= 0) update(work.entries[index])
        }
    }
}
