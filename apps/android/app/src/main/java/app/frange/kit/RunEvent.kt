package app.frange.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement

sealed interface RunEvent {
    data object RunStarted : RunEvent
    data object RunFinished : RunEvent
    data class RunError(val message: String) : RunEvent
    data class TextStart(val id: String) : RunEvent
    data class TextDelta(val id: String, val delta: String) : RunEvent
    data class TextEnd(val id: String) : RunEvent
    data object ReasoningStart : RunEvent
    data class ReasoningDelta(val delta: String) : RunEvent
    data object ReasoningEnd : RunEvent
    data class ToolStart(val id: String, val name: String) : RunEvent
    data class ToolArgs(val id: String, val delta: String) : RunEvent
    data class ToolEnd(val id: String) : RunEvent
    data class ToolResult(val id: String, val content: String?) : RunEvent
    data class Activity(val id: String, val content: ActivityContent) : RunEvent
    data class BrowserLive(val id: String, val content: BrowserLiveContent) : RunEvent
    data class Custom(val name: String, val value: JsonElement?) : RunEvent
    data object Unknown : RunEvent

    companion object {
        fun decode(data: ByteArray): RunEvent? = try {
            parse(BridgeJson.parseToJsonElement(String(data, Charsets.UTF_8)))
        } catch (_: Exception) {
            null
        }

        fun parse(element: JsonElement): RunEvent {
            val messageId = element["messageId"].str
            val toolId = element["toolCallId"].str
            val delta = element["delta"].str ?: ""
            return when (element["type"].str) {
                "RUN_STARTED" -> RunStarted
                "RUN_FINISHED" -> RunFinished
                "RUN_ERROR" -> RunError(element["message"].str ?: "The run failed.")
                "TEXT_MESSAGE_START" -> messageId?.let { TextStart(it) } ?: Unknown
                "TEXT_MESSAGE_CONTENT" -> messageId?.let { TextDelta(it, delta) } ?: Unknown
                "TEXT_MESSAGE_END" -> messageId?.let { TextEnd(it) } ?: Unknown
                "REASONING_MESSAGE_START" -> ReasoningStart
                "REASONING_MESSAGE_CONTENT" -> ReasoningDelta(delta)
                "REASONING_MESSAGE_END" -> ReasoningEnd
                "TOOL_CALL_START" -> toolId?.let { ToolStart(it, element["toolCallName"].str ?: "tool") } ?: Unknown
                "TOOL_CALL_ARGS" -> toolId?.let { ToolArgs(it, delta) } ?: Unknown
                "TOOL_CALL_END" -> toolId?.let { ToolEnd(it) } ?: Unknown
                "TOOL_CALL_RESULT" -> toolId?.let { ToolResult(it, element["content"].str) } ?: Unknown
                "ACTIVITY_SNAPSHOT" -> {
                    val actType = element["activityType"].str
                    if (messageId == null) return Unknown
                    if (actType == "hermes-browser-live") {
                        val content = element["content"]?.let {
                            runCatching { BridgeJson.decodeFromJsonElement<BrowserLiveContent>(it) }.getOrNull()
                        } ?: return Unknown
                        return BrowserLive(messageId, content)
                    }
                    if (actType != "open-generative-ui") return Unknown
                    val content = element["content"]?.let {
                        runCatching { BridgeJson.decodeFromJsonElement<ActivityContent>(it) }.getOrNull()
                    } ?: return Unknown
                    Activity(messageId, content)
                }
                "CUSTOM" -> element["name"].str?.let { Custom(it, element["value"]) } ?: Unknown
                else -> Unknown
            }
        }
    }
}
