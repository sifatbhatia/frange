package app.frange.kit

import kotlinx.serialization.json.decodeFromJsonElement

import java.util.UUID

object HistoryBuilder {
    private val companionNote = Regex("\\n*\\[Companion app][^\\n]*")
    private val contextMarker = Regex("\\n*---\\s*Attached Context\\s*---")
    private val contextFile = Regex("@file:(.+?)(?:\\s+[(—]|$)", RegexOption.MULTILINE)
    private val imageMarker = Regex("^\\[User attached image: ([^]]+)]")
    private val tokenSuffix = Regex("\\s+\\(\\d+ tokens?\\)$")

    fun splitAttachmentRefs(text: String): Pair<String, List<String>> {
        val files = mutableListOf<String>()
        val seen = mutableSetOf<String>()
        fun add(file: String) {
            if (seen.add(file)) files.add(file)
        }

        var head = text
        val marker = contextMarker.find(text)
        if (marker != null) {
            head = text.substring(0, marker.range.first)
            val context = text.substring(marker.range.first)
            for (match in contextFile.findAll(context)) {
                add(fileName(match.groupValues[1]))
            }
        }

        val lines = mutableListOf<String>()
        for (line in head.split("\n")) {
            if (line.startsWith("@file:")) {
                add(fileName(line.substring(6)))
            } else {
                val image = imageMarker.find(line)
                if (image != null) add(image.groupValues[1]) else lines.add(line)
            }
        }
        return lines.joinToString("\n").trim() to files
    }

    private fun fileName(path: String): String =
        path.trim()
            .replace(tokenSuffix, "")
            .split('/', '\\')
            .lastOrNull() ?: ""

    fun build(messages: List<HistoryMessage>, limit: Int = 200): List<ChatItem> {
        val items = mutableListOf<ChatItem>()
        val tools = mutableMapOf<String, Pair<Int, Int>>()
        var workIndex: Int? = null
        var lastAt: Double? = null

        fun closeWork(at: Double?) {
            val index = workIndex ?: return
            val content = items.getOrNull(index)?.content
            if (content is ChatItem.Content.WorkItem) {
                val work = content.work.deepCopy().apply { finish(at ?: lastAt) }
                items[index] = items[index].copy(content = ChatItem.Content.WorkItem(work))
            }
            workIndex = null
        }

        fun appendWork(entry: Work.Entry, at: Double?): Pair<Int, Int> {
            val index = workIndex ?: run {
                items.add(ChatItem.of(ChatItem.Content.WorkItem(Work(startedAt = at))))
                workIndex = items.size - 1
                items.size - 1
            }
            val content = items[index].content as ChatItem.Content.WorkItem
            val work = content.work.deepCopy()
            val position = work.entries.size
            work.entries.add(entry)
            items[index] = items[index].copy(content = ChatItem.Content.WorkItem(work))
            return index to position
        }

        for (message in messages) {
            val at = message.ts
            if (at != null) lastAt = at
            val text = message.content.str ?: ""
            val id = message.id ?: UUID.randomUUID().toString()

            when (message.role) {
                "user" -> {
                    closeWork(at)
                    val (body, files) = splitAttachmentRefs(companionNote.replace(text, ""))
                    if (body.isNotEmpty() || files.isNotEmpty()) {
                        items.add(ChatItem(id, ChatItem.Content.User(body, files, message.reactions.orEmpty().mapNotNull { it.emoji?.takeIf { e -> e.isNotBlank() } })))
                    }
                }
                "assistant" -> {
                    for (call in message.toolCalls.orEmpty()) {
                        val name = call.function?.name ?: "tool"
                        if (name == "hermes_clarify") continue
                        val callId = call.id ?: UUID.randomUUID().toString()
                        tools[callId] = appendWork(
                            Work.Entry.tool(id = callId, name = name, args = call.function?.arguments ?: "", done = true),
                            at,
                        )
                    }
                    if (text.trim().isNotEmpty()) {
                        closeWork(at)
                        items.add(ChatItem(id, ChatItem.Content.Assistant(text, streaming = false)))
                    }
                }
                "reasoning" -> {
                    if (text.trim().isNotEmpty()) {
                        appendWork(Work.Entry(id = UUID.randomUUID().toString(), kind = Work.Entry.Kind.Reasoning, text = text, done = true), at)
                    }
                }
                "tool" -> {
                    val callId = message.toolCallId
                    val position = callId?.let { tools[it] }
                    val content = position?.let { items.getOrNull(it.first)?.content }
                    if (position != null && content is ChatItem.Content.WorkItem && (text.isNotEmpty() || message.contentPending == true)) {
                        val work = content.work.deepCopy()
                        if (text.isNotEmpty()) work.entries[position.second].result = text
                        else work.entries[position.second].pending = true
                        items[position.first] = items[position.first].copy(content = ChatItem.Content.WorkItem(work))
                    }
                }
                "activity" -> {
                    closeWork(at)
                    val raw = message.activityContent
                    if (raw != null) {
                        if (message.activityType == "hermes-browser-live") {
                            runCatching { BridgeJson.decodeFromJsonElement<BrowserLiveContent>(raw) }.getOrNull()?.let {
                                items.add(ChatItem(id, ChatItem.Content.BrowserLiveItem(it)))
                            }
                        } else {
                            runCatching { BridgeJson.decodeFromJsonElement<ActivityContent>(raw) }.getOrNull()?.let {
                                items.add(ChatItem(id, ChatItem.Content.ActivityItem(it)))
                            }
                        }
                    }
                }
                "system" -> {
                    // A machinery notice the bridge re-classified out of the user stream.
                    closeWork(at)
                    val summary = message.summary?.takeIf { it.isNotBlank() } ?: "Background notice"
                    items.add(ChatItem(id, ChatItem.Content.SystemItem(summary, message.detail ?: "")))
                }
            }
        }

        closeWork(lastAt)
        return items.takeLast(maxOf(0, limit))
    }
}
