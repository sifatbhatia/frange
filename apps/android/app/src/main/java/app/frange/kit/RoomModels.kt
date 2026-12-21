package app.frange.kit

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject

/** Error body returned by /api/rooms*. `admitted == false` means a send never entered the log. */
@Serializable
data class RoomErrorResponse(
    val error: String? = null,
    val admitted: Boolean? = null,
    val reason: String? = null,
    val text: String? = null,
    val eventId: String? = null,
)

@Serializable
data class RoomMember(
    val memberId: String? = null,
    val profile: String? = null,
    val handle: String? = null,
    val displayName: String? = null,
    val colorIndex: Int? = null,
    val target: JsonObject? = null,
)

@Serializable
data class RoomDriverSummary(
    val working: Boolean? = null,
    val blocked: Boolean? = null,
    val counts: Map<String, Int>? = null,
)

@Serializable
data class RoomSummary(
    val id: String? = null,
    val roomId: String? = null,
    val name: String? = null,
    val members: List<RoomMember>? = null,
    val authorityGatewayId: String? = null,
    val authorityEpoch: Int? = null,
    val revision: Int? = null,
    val createdAt: Double? = null,
    val updatedAt: Double? = null,
    val latestSeq: Long? = null,
    val disbandedAt: Double? = null,
    val state: String? = null,
    val driver: RoomDriverSummary? = null,
) {
    val stableId: String get() = roomId ?: id.orEmpty()
    val memberCount: Int get() = members?.size ?: 0
}

@Serializable
data class RoomListResponse(
    val offlineFallback: Boolean = false,
    val available: Boolean? = null,
    val driver: Boolean? = null,
    val reason: String? = null,
    val seatableProfiles: List<String>? = null,
    val methods: List<String>? = null,
    val features: List<String>? = null,
    val maxLogLimit: Int? = null,
    val rooms: List<RoomSummary>? = null,
    val nextOffset: Int? = null,
)

@Serializable
data class RoomContext(
    val purpose: String? = null,
    val notes: String? = null,
    val routing: String? = null,
    @SerialName("lead_member_id") val leadMemberId: String? = null,
)

@Serializable
data class RoomMemberActivity(
    @SerialName("member_id") val memberId: String? = null,
    val status: String? = null,
    @SerialName("thread_id") val threadId: String? = null,
    @SerialName("round_index") val roundIndex: Int? = null,
    @SerialName("started_at") val startedAt: Double? = null,
    val tool: String? = null,
    @SerialName("progress_at") val progressAt: Double? = null,
)

/** Raw gateway driver status. The app renders the projected `presence` entries instead. */
@Serializable
data class RoomDriverStatus(
    val running: Boolean? = null,
    val working: Boolean? = null,
    val blocked: Boolean? = null,
    val counts: Map<String, Int>? = null,
    @SerialName("pending_actions") val pendingActions: List<JsonObject>? = null,
    @SerialName("member_activity") val memberActivity: List<RoomMemberActivity>? = null,
    @SerialName("last_error") val lastError: String? = null,
    @SerialName("max_rounds") val maxRounds: Int? = null,
    @SerialName("max_continues") val maxContinues: Int? = null,
    @SerialName("routing_modes") val routingModes: List<String>? = null,
    @SerialName("peer_routes") val peerRoutes: List<JsonObject>? = null,
)

@Serializable
data class RoomCapabilities(
    val driver: Boolean? = null,
    val methods: List<String>? = null,
    val features: List<String>? = null,
    val maxLogLimit: Int? = null,
)

@Serializable
data class RoomSpeaker(
    val memberId: String? = null,
    val profile: String? = null,
    val handle: String? = null,
    val displayName: String? = null,
    val colorIndex: Int? = null,
)

@Serializable
data class RoomToolRecord(
    val name: String? = null,
    val status: String? = null,
    @SerialName("duration_s") val durationSeconds: Double? = null,
)

@Serializable
data class RoomRetry(
    val taskId: String? = null,
    val memberId: String? = null,
)

@Serializable
data class RoomContinueDiscussion(
    val discussionEventId: String? = null,
    val threadId: String? = null,
)

@Serializable
data class RoomTranscriptRow(
    val id: String? = null,
    val role: String? = null,
    val content: String? = null,
    val summary: String? = null,
    val detail: String? = null,
    val tone: String? = null,
    val ts: Double? = null,
    val seq: Long? = null,
    val eventId: String? = null,
    val kind: String? = null,
    val speaker: RoomSpeaker? = null,
    val threadId: String? = null,
    val discussionEventId: String? = null,
    val roundIndex: Int? = null,
    val memberIndex: Int? = null,
    val taskId: String? = null,
    val turnId: String? = null,
    val attachments: List<JsonObject>? = null,
    val toolRecords: List<RoomToolRecord>? = null,
    val toolsOmitted: Int? = null,
    val retry: RoomRetry? = null,
    val continueDiscussion: RoomContinueDiscussion? = null,
    val toolCalls: List<HistoryToolCall>? = null,
)

@Serializable
data class RoomPresenceEntry(
    val memberId: String? = null,
    val status: String? = null,
    val threadId: String? = null,
    val roundIndex: Int? = null,
    val startedAt: Double? = null,
    val tool: String? = null,
    val progressAt: Double? = null,
    val speaker: RoomSpeaker? = null,
    val label: String? = null,
)

@Serializable
data class RoomPaging(
    val mode: String? = null,
    val cursor: Long? = null,
    val latestSeq: Long? = null,
    val oldestSeq: Long? = null,
    val newestSeq: Long? = null,
    val hasMore: Boolean? = null,
    val hasOlder: Boolean? = null,
    val hasNewer: Boolean? = null,
    val limit: Int? = null,
)

@Serializable
data class RoomOpenResponse(
    val room: RoomSummary? = null,
    val context: RoomContext? = null,
    val driver: RoomDriverStatus? = null,
    val changeEvents: Boolean? = null,
    val capabilities: RoomCapabilities? = null,
    val rows: List<RoomTranscriptRow>? = null,
    val presence: List<RoomPresenceEntry>? = null,
    val pendingActions: List<JsonObject>? = null,
    val paging: RoomPaging? = null,
)

/** Raw room event shape returned by send/continue/control responses. */
@Serializable
data class RoomEvent(
    @SerialName("room_id") val roomId: String? = null,
    val seq: Long? = null,
    @SerialName("event_id") val eventId: String? = null,
    val kind: String? = null,
    val actor: JsonObject? = null,
    val payload: JsonObject? = null,
    @SerialName("created_at") val createdAt: Double? = null,
)

@Serializable
data class RoomCreateResponse(
    val room: RoomSummary? = null,
    val seatableProfiles: List<String>? = null,
)

@Serializable
data class RoomSendResponse(
    val ok: Boolean? = null,
    val event: RoomEvent? = null,
    val clientEventId: String? = null,
    val accepted: Boolean? = null,
    val driverStarted: Boolean? = null,
)

@Serializable
data class RoomControlResponse(
    val ok: Boolean? = null,
    val cancelled: Int? = null,
    val cancelId: String? = null,
    val continued: Boolean? = null,
    val event: RoomEvent? = null,
)

@Serializable
data class RoomMembersResponse(
    val room: RoomSummary? = null,
    val revision: Int? = null,
)

@Serializable
data class RoomRenameResponse(
    val room: RoomSummary? = null,
    val eventId: String? = null,
)

@Serializable
data class RoomContextResponse(
    val context: RoomContext? = null,
    val event: RoomEvent? = null,
    val eventId: String? = null,
)

@Serializable
data class RoomDisbandResponse(val ok: Boolean? = null)

@Serializable
data class RoomChangeEvent(
    @SerialName("room_ids") val roomIds: List<String>? = null,
    @SerialName("broadcast_id") val broadcastId: String? = null,
)

@Serializable
data class RoomMemberSpec(
    val profile: String,
    val displayName: String? = null,
)
