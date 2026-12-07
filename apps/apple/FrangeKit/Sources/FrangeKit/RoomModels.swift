import Foundation

/// Error body returned by /api/rooms*. `admitted == false` means a send never entered the log.
public struct RoomErrorResponse: Codable, Equatable, Sendable {
    public let error: String?
    public let admitted: Bool?
    public let reason: String?
    public let text: String?
    public let eventId: String?
}

public struct RoomMember: Codable, Equatable, Sendable {
    public let memberId: String?
    public let profile: String?
    public let handle: String?
    public let displayName: String?
    public let colorIndex: Int?
    public let target: [String: JSONValue]?
}

public struct RoomDriverSummary: Codable, Equatable, Sendable {
    public let working: Bool?
    public let blocked: Bool?
    public let counts: [String: Int]?
}

public struct RoomSummary: Codable, Equatable, Sendable {
    public let id: String?
    public let roomId: String?
    public let name: String?
    public let members: [RoomMember]?
    public let authorityGatewayId: String?
    public let authorityEpoch: Int?
    public let revision: Int?
    public let createdAt: Double?
    public let updatedAt: Double?
    public let latestSeq: Int64?
    public let disbandedAt: Double?
    public let state: String?
    public let driver: RoomDriverSummary?

    public var stableId: String { roomId ?? id ?? "" }
    public var memberCount: Int { members?.count ?? 0 }
}

public struct RoomListResponse: Codable, Equatable, Sendable {
    public let available: Bool?
    public let driver: Bool?
    public let reason: String?
    public let seatableProfiles: [String]?
    public let methods: [String]?
    public let features: [String]?
    public let maxLogLimit: Int?
    public let rooms: [RoomSummary]?
    public let nextOffset: Int?
}

public struct RoomContext: Codable, Equatable, Sendable {
    public let purpose: String?
    public let notes: String?
    public let routing: String?
    public let leadMemberId: String?

    enum CodingKeys: String, CodingKey {
        case purpose, notes, routing
        case leadMemberId = "lead_member_id"
    }
}

public struct RoomMemberActivity: Codable, Equatable, Sendable {
    public let memberId: String?
    public let status: String?
    public let threadId: String?
    public let roundIndex: Int?
    public let startedAt: Double?
    public let tool: String?
    public let progressAt: Double?

    enum CodingKeys: String, CodingKey {
        case status, tool
        case memberId = "member_id"
        case threadId = "thread_id"
        case roundIndex = "round_index"
        case startedAt = "started_at"
        case progressAt = "progress_at"
    }
}

/// Raw gateway driver status. The app renders the projected `presence` entries instead.
public struct RoomDriverStatus: Codable, Equatable, Sendable {
    public let running: Bool?
    public let working: Bool?
    public let blocked: Bool?
    public let counts: [String: Int]?
    public let pendingActions: [[String: JSONValue]]?
    public let memberActivity: [RoomMemberActivity]?
    public let lastError: String?
    public let maxRounds: Int?
    public let maxContinues: Int?
    public let routingModes: [String]?
    public let peerRoutes: [[String: JSONValue]]?

    enum CodingKeys: String, CodingKey {
        case running, working, blocked, counts
        case pendingActions = "pending_actions"
        case memberActivity = "member_activity"
        case lastError = "last_error"
        case maxRounds = "max_rounds"
        case maxContinues = "max_continues"
        case routingModes = "routing_modes"
        case peerRoutes = "peer_routes"
    }
}

public struct RoomCapabilities: Codable, Equatable, Sendable {
    public let driver: Bool?
    public let methods: [String]?
    public let features: [String]?
    public let maxLogLimit: Int?
}

public struct RoomSpeaker: Codable, Equatable, Sendable {
    public let memberId: String?
    public let profile: String?
    public let handle: String?
    public let displayName: String?
    public let colorIndex: Int?
}

public struct RoomToolRecord: Codable, Equatable, Sendable {
    public let name: String?
    public let status: String?
    public let durationSeconds: Double?

    enum CodingKeys: String, CodingKey {
        case name, status
        case durationSeconds = "duration_s"
    }
}

public struct RoomRetry: Codable, Equatable, Sendable {
    public let taskId: String?
    public let memberId: String?
}

public struct RoomContinueDiscussion: Codable, Equatable, Sendable {
    public let discussionEventId: String?
    public let threadId: String?
}

public struct RoomTranscriptRow: Codable, Equatable, Sendable {
    public let id: String?
    public let role: String?
    public let content: String?
    public let summary: String?
    public let detail: String?
    public let tone: String?
    public let ts: Double?
    public let seq: Int64?
    public let eventId: String?
    public let kind: String?
    public let speaker: RoomSpeaker?
    public let threadId: String?
    public let discussionEventId: String?
    public let roundIndex: Int?
    public let memberIndex: Int?
    public let taskId: String?
    public let turnId: String?
    public let attachments: [[String: JSONValue]]?
    public let toolRecords: [RoomToolRecord]?
    public let toolsOmitted: Int?
    public let retry: RoomRetry?
    public let continueDiscussion: RoomContinueDiscussion?
    public let toolCalls: [HistoryToolCall]?
}

public struct RoomPresenceEntry: Codable, Equatable, Sendable {
    public let memberId: String?
    public let status: String?
    public let threadId: String?
    public let roundIndex: Int?
    public let startedAt: Double?
    public let tool: String?
    public let progressAt: Double?
    public let speaker: RoomSpeaker?
    public let label: String?
}

public struct RoomPaging: Codable, Equatable, Sendable {
    public let mode: String?
    public let cursor: Int64?
    public let latestSeq: Int64?
    public let oldestSeq: Int64?
    public let newestSeq: Int64?
    public let hasMore: Bool?
    public let hasOlder: Bool?
    public let hasNewer: Bool?
    public let limit: Int?
}

public struct RoomOpenResponse: Codable, Equatable, Sendable {
    public let room: RoomSummary?
    public let context: RoomContext?
    public let driver: RoomDriverStatus?
    public let changeEvents: Bool?
    public let capabilities: RoomCapabilities?
    public let rows: [RoomTranscriptRow]?
    public let presence: [RoomPresenceEntry]?
    public let pendingActions: [[String: JSONValue]]?
    public let paging: RoomPaging?
}

/// Raw room event shape returned by send/continue/control responses.
public struct RoomEvent: Codable, Equatable, Sendable {
    public let roomId: String?
    public let seq: Int64?
    public let eventId: String?
    public let kind: String?
    public let actor: [String: JSONValue]?
    public let payload: [String: JSONValue]?
    public let createdAt: Double?

    enum CodingKeys: String, CodingKey {
        case kind, actor, payload
        case roomId = "room_id"
        case seq
        case eventId = "event_id"
        case createdAt = "created_at"
    }
}

public struct RoomCreateResponse: Codable, Equatable, Sendable {
    public let room: RoomSummary?
    public let seatableProfiles: [String]?
}

public struct RoomSendResponse: Codable, Equatable, Sendable {
    public let ok: Bool?
    public let event: RoomEvent?
    public let clientEventId: String?
    public let accepted: Bool?
    public let driverStarted: Bool?
}

public struct RoomControlResponse: Codable, Equatable, Sendable {
    public let ok: Bool?
    public let cancelled: Int?
    public let cancelId: String?
    public let continued: Bool?
    public let event: RoomEvent?
}

public struct RoomMembersResponse: Codable, Equatable, Sendable {
    public let room: RoomSummary?
    public let revision: Int?
}

public struct RoomRenameResponse: Codable, Equatable, Sendable {
    public let room: RoomSummary?
    public let eventId: String?
}

public struct RoomContextResponse: Codable, Equatable, Sendable {
    public let context: RoomContext?
    public let event: RoomEvent?
    public let eventId: String?
}

public struct RoomDisbandResponse: Codable, Equatable, Sendable {
    public let ok: Bool?
}

public struct RoomChangeEvent: Codable, Equatable, Sendable {
    public let roomIds: [String]?
    public let broadcastId: String?

    enum CodingKeys: String, CodingKey {
        case roomIds = "room_ids"
        case broadcastId = "broadcast_id"
    }
}

public struct RoomMemberSpec: Codable, Equatable, Sendable {
    public let profile: String
    public let displayName: String?

    public init(profile: String, displayName: String? = nil) {
        self.profile = profile
        self.displayName = displayName
    }
}

/// One room approval row decoded back into the fields /api/rooms/control action=approve needs.
public struct RoomApproval: Equatable, Sendable {
    public let prompt: Prompt
    public let memberId: String
    public let taskId: String
    public let requestId: String
    public let generation: Int
    public let speaker: RoomSpeaker?

    private init(prompt: Prompt, memberId: String, taskId: String, requestId: String, generation: Int, speaker: RoomSpeaker?) {
        self.prompt = prompt
        self.memberId = memberId
        self.taskId = taskId
        self.requestId = requestId
        self.generation = generation
        self.speaker = speaker
    }

    public static func parse(_ row: RoomTranscriptRow) -> RoomApproval? {
        guard let call = row.toolCalls?.first(where: { $0.function?.name == "hermes_prompt_approval" }),
              let arguments = call.function?.arguments,
              let object = try? JSONDecoder().decode([String: JSONValue].self, from: Data(arguments.utf8)),
              let prompt = Prompt(kind: .approval, json: arguments),
              let memberId = object["member_id"]?.string ?? row.speaker?.memberId,
              let taskId = object["task_id"]?.string ?? row.taskId
        else { return nil }
        let requestId = object["request_id"]?.string ?? object["promptId"]?.string ?? prompt.promptId
        let generation = object["execution_generation"]?.number.map { Int($0) } ?? prompt.generation ?? 0
        guard !requestId.isEmpty, generation > 0 else { return nil }
        return RoomApproval(prompt: prompt, memberId: memberId, taskId: taskId, requestId: requestId, generation: generation, speaker: row.speaker)
    }
}
