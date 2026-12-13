package app.frange.kit

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement

@Serializable
data class BridgeErrorResponse(val error: String? = null)

@Serializable
data class HealthResponse(
    val ok: Boolean? = null,
    val gateway: Boolean? = null,
    val service: String? = null,
    val version: String? = null,
)

@Serializable
data class SessionsResponse(
    val sessions: List<SessionSummary>? = null,
    @SerialName("next_cursor") val nextCursor: String? = null,
)

@Serializable
data class SessionSummary(
    val id: String? = null,
    val title: String? = null,
    val preview: String? = null,
    @SerialName("last_reply") val lastReply: String? = null,
    @SerialName("started_at") val startedAt: Double? = null,
    @SerialName("last_active_at") val lastActiveAt: Double? = null,
    @SerialName("message_count") val messageCount: Int? = null,
    val source: String? = null,
    val running: Boolean? = null,
)

/** One open human-in-the-loop question the bridge parked (legacy frame path), from GET /api/requests. */
@Serializable
data class PendingRequestsResponse(val requests: List<BridgeRequest>? = null)

@Serializable
data class BridgeRequest(
    val id: String? = null,
    val method: String? = null,
    val sessionId: String? = null,
    val params: Map<String, JsonElement>? = null,
    val createdAt: Double? = null,
)

@Serializable
data class OpenThreadResponse(
    val threadId: String? = null,
    val sessionId: String? = null,
    val messages: List<HistoryMessage>? = null,
    val running: Boolean? = null,
    val info: Map<String, JsonElement>? = null,
    val agent: ThreadAgent? = null,
)

@Serializable
data class ThreadAgent(val id: String? = null, val name: String? = null, val transport: String? = null)

@Serializable
data class HistoryMessage(
    val id: String? = null,
    val role: String? = null,
    val content: JsonElement? = null,
    val ts: Double? = null,
    val toolCalls: List<HistoryToolCall>? = null,
    val toolCallId: String? = null,
    val activityType: String? = null,
    val activityContent: JsonElement? = null,
    /** A tool output the bridge holds but left out of the history; fetched when its fold opens. */
    val contentPending: Boolean? = null,
    val reactions: List<HistoryReaction>? = null,
    /** role "system": "machinery" — a gateway-injected notice, never something the user typed. */
    val tone: String? = null,
    /** role "system": the single dim line that renders collapsed. */
    val summary: String? = null,
    /** role "system": the full raw payload, shown only when the row is expanded. */
    val detail: String? = null,
)

@Serializable
data class HistoryReaction(val emoji: String? = null, val author: String? = null)

@Serializable
data class ToolResultResponse(val content: String? = null)

@Serializable
data class HistoryToolCall(
    val id: String? = null,
    val type: String? = null,
    val function: Function? = null,
) {
    @Serializable
    data class Function(val name: String? = null, val arguments: String? = null)
}

@Serializable
data class ActivityContent(
    val status: String? = null,
    val html: String? = null,
    val css: String? = null,
    val jsFunctions: Map<String, String>? = null,
    val jsExpressions: Map<String, String>? = null,
    val initialHeight: Double? = null,
    val placeholderMessages: List<String>? = null,
    val error: String? = null,
)

@Serializable
data class BrowserLiveContent(
    val sessionId: String = "latest",
    val active: Boolean = false,
    val interactive: Boolean = true,
    val label: String? = null,
    val url: String? = null,
    val title: String? = null,
    val success: Boolean? = null,
    val width: Int? = null,
    val height: Int? = null,
    val frameUrl: String? = null,
    val statusUrl: String? = null,
    val inputUrl: String? = null,
    val snapshotUrl: String? = null,
)

@Serializable
data class SteerResponse(val status: String? = null, val reason: String? = null)

@Serializable
data class OKResponse(val ok: Boolean? = null)

@Serializable
data class PromptResponse(
    val status: String? = null,
    @SerialName("prompt_id") val promptId: String? = null,
    val resolved: Int? = null,
)

@Serializable
data class ModelOptionsResponse(
    val providers: List<ModelProvider>? = null,
    val model: String? = null,
    val provider: String? = null,
)

@Serializable
data class FusionModel(val model: String, val provider: String)

@Serializable
data class FusionDefaults(val lead: FusionModel, val sidekick: FusionModel)

@Serializable
data class FusionStatus(val available: Boolean = false, val defaults: FusionDefaults? = null)

/**
 * Per-model picker metadata the gateway already sends beside each provider row: whether the route
 * takes reasoning at all, which levels it declares, the account's real context budget, and whether
 * thinking can be turned off. Absent fields mean "the catalog stayed silent".
 */
@Serializable
data class ModelCapabilities(
    val fast: Boolean? = null,
    val reasoning: Boolean? = null,
    val ultrafast: Boolean? = null,
    val daybreak: Boolean? = null,
    @SerialName("context_window") val contextWindow: Int? = null,
    @SerialName("reasoning_efforts") val reasoningEfforts: List<String>? = null,
    @SerialName("can_disable_reasoning") val canDisableReasoning: Boolean? = null,
)

@Serializable
data class ModelProvider(
    val slug: String? = null,
    val name: String? = null,
    val models: List<String>? = null,
    val capabilities: Map<String, ModelCapabilities>? = null,
    val names: Map<String, String>? = null,
    @SerialName("is_current") val isCurrent: Boolean? = null,
    val warning: String? = null,
    val authenticated: Boolean? = null,
    @SerialName("modelCount") val modelCount: Int? = null,
    @SerialName("isDefault") val isDefault: Boolean? = null,
    @SerialName("isUserDefined") val isUserDefined: Boolean? = null,
    @SerialName("authType") val authType: String? = null,
    @SerialName("keyEnv") val keyEnv: String? = null,
    val source: String? = null,
    @SerialName("apiUrl") val apiUrl: String? = null,
)

@Serializable
data class ProvidersResponse(
    val providers: List<ModelProvider>? = null,
    val model: String? = null,
    val provider: String? = null,
)

@Serializable
data class ProviderResponse(val provider: ModelProvider? = null)

@Serializable
data class CustomProvider(
    val name: String,
    @SerialName("base_url") val baseUrl: String,
    @SerialName("key_env") val keyEnv: String? = null,
)

@Serializable
data class CustomProvidersResponse(val providers: List<CustomProvider>? = null)

@Serializable
data class FallbackProvider(
    val provider: String,
    val model: String,
    @SerialName("key_env") val keyEnv: String? = null,
)

@Serializable
data class FallbackProvidersResponse(val providers: List<FallbackProvider>? = null)

@Serializable
data class RefreshRuntimeResponse(
    val mode: String? = null,
    val ok: Boolean? = null,
    val consentRequired: Boolean? = null,
    val warnings: List<String>? = null,
    val summary: String? = null,
    val cost: String? = null,
)

@Serializable
data class ModelChangeResponse(
    @SerialName("session_id") val sessionId: String? = null,
    val operation: String? = null,
    val revision: Int? = null,
    val model: String? = null,
    val provider: String? = null,
    val info: Map<String, JsonElement>? = null,
)

@Serializable
data class UploadResponse(val id: String? = null, val size: Int? = null)

@Serializable
data class BotsResponse(val bots: List<BotSummary>? = null)

@Serializable
data class BotSummary(
    val name: String? = null,
    val title: String? = null,
    val description: String? = null,
    val model: String? = null,
    val isDefault: Boolean? = null,
    val canonicalId: String? = null,
    val preview: String? = null,
)

@Serializable
data class RPCResponse<T>(val result: T? = null)

@Serializable
data class SlashCompletions(
    val items: List<Item>? = null,
    @SerialName("replace_from") val replaceFrom: Int? = null,
) {
    @Serializable
    data class Item(
        val text: String? = null,
        val display: String? = null,
        val meta: String? = null,
        val kind: String? = null,
    )
}

@Serializable
data class SlashResult(
    val output: String? = null,
    val warning: String? = null,
    val type: String? = null,
    val target: String? = null,
    val message: String? = null,
    val notice: String? = null,
    val display: String? = null,
    val name: String? = null,
    val status: String? = null,
)

@Serializable
data class AgentsResponse(
    val agents: List<AgentSummary>? = null,
    val projects: List<ProjectSummary>? = null,
)

@Serializable
data class AgentSummary(
    val id: String? = null,
    val name: String? = null,
    val available: Boolean? = null,
    val note: String? = null,
    val source: String? = null,
)

@Serializable
data class ProjectSummary(val name: String? = null)

@Serializable
data class AgentThreadsResponse(val threads: List<AgentThread>? = null)

@Serializable
data class AgentThread(
    val threadId: String? = null,
    val agent: String? = null,
    val transport: String? = null,
    val title: String? = null,
    val updatedAt: Double? = null,
    val project: String? = null,
    val running: Boolean? = null,
)

@Serializable
data class ThreadsResponse(val threads: List<ThreadRecord>? = null)

@Serializable
data class ThreadRecord(
    val threadId: String? = null,
    val sessionId: String? = null,
    val createdAt: Double? = null,
    val title: String? = null,
    val profile: String? = null,
    val told: Boolean? = null,
    val agent: String? = null,
    val cwd: String? = null,
    val acpSessionId: String? = null,
    val updatedAt: Double? = null,
    val profileConnected: Boolean? = null,
)
