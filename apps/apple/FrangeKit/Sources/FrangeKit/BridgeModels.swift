import Foundation

public enum JSONValue: Codable, Equatable, Sendable {
    case string(String), number(Double), bool(Bool), object([String: JSONValue]), array([JSONValue]), null

    public init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() { self = .null }
        else if let bool = try? container.decode(Bool.self) { self = .bool(bool) }
        else if let number = try? container.decode(Double.self) { self = .number(number) }
        else if let string = try? container.decode(String.self) { self = .string(string) }
        else if let object = try? container.decode([String: JSONValue].self) { self = .object(object) }
        else { self = .array(try container.decode([JSONValue].self)) }
    }

    public func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case let .string(value): try container.encode(value)
        case let .number(value): try container.encode(value)
        case let .bool(value): try container.encode(value)
        case let .object(value): try container.encode(value)
        case let .array(value): try container.encode(value)
        case .null: try container.encodeNil()
        }
    }

    public subscript(key: String) -> JSONValue? { object?[key] }
    public var object: [String: JSONValue]? { if case let .object(value) = self { return value }; return nil }
    public var string: String? { if case let .string(value) = self { return value }; return nil }
    public var array: [JSONValue]? { if case let .array(value) = self { return value }; return nil }
    public var bool: Bool? { if case let .bool(value) = self { return value }; return nil }
    public var number: Double? { if case let .number(value) = self { return value }; return nil }
}

public struct BridgeErrorResponse: Codable, Equatable, Sendable {
    public let error: String?
}

public struct HealthResponse: Codable, Equatable, Sendable {
    public let ok: Bool?
    public let gateway: Bool?
    public let service: String?
    public let version: String?
}

public struct SessionsResponse: Codable, Equatable, Sendable {
    public let sessions: [SessionSummary]?
    public let nextCursor: String?

    enum CodingKeys: String, CodingKey { case sessions; case nextCursor = "next_cursor" }
}

public struct SessionSummary: Codable, Equatable, Sendable {
    public let id: String?
    public let title: String?
    public let preview: String?
    public let startedAt: Double?
    public let lastActiveAt: Double?
    public let messageCount: Int?
    public let source: String?
    public let running: Bool?

    enum CodingKeys: String, CodingKey {
        case id, title, preview, source, running
        case startedAt = "started_at", lastActiveAt = "last_active_at", messageCount = "message_count"
    }
}

public struct OpenThreadResponse: Codable, Equatable, Sendable {
    public let admissionId: String?
    public let historyCursor: String?
    public let historyReset: Bool?
    public let prompts: [JSONValue]?
    public let offlineFallback: Bool?
    public let threadId: String?
    public let sessionId: String?
    public let messages: [HistoryMessage]?
    public let running: Bool?
    public let info: [String: JSONValue]?
    public let agent: ThreadAgent?
}

public struct ThreadAgent: Codable, Equatable, Sendable {
    public let id: String?
    public let name: String?
    public let transport: String?
}

public struct HistoryMessage: Codable, Equatable, Sendable {
    public let id: String?
    public let role: String?
    public let content: JSONValue?
    public let ts: Double?
    public let toolCalls: [HistoryToolCall]?
    public let toolCallId: String?
    public let activityType: String?
    public let activityContent: ActivityContent?
    public let browserLiveContent: BrowserLiveContent?
    /// A tool output the bridge holds but left out of the history; fetched when its entry opens.
    public let contentPending: Bool?
    public let reactions: [HistoryReaction]?
    /// role "system": "machinery" — a gateway-injected notice, never something the user typed.
    public let tone: String?
    /// role "system": the single dim line that renders collapsed.
    public let summary: String?
    /// role "system": the full raw payload, shown only when the row is expanded.
    public let detail: String?

    private enum CodingKeys: String, CodingKey {
        case id, role, content, ts, toolCalls, toolCallId, activityType, activityContent, contentPending, reactions, tone, summary, detail
    }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        id = try c.decodeIfPresent(String.self, forKey: .id)
        role = try c.decodeIfPresent(String.self, forKey: .role)
        content = try c.decodeIfPresent(JSONValue.self, forKey: .content)
        ts = try c.decodeIfPresent(Double.self, forKey: .ts)
        toolCalls = try c.decodeIfPresent([HistoryToolCall].self, forKey: .toolCalls)
        toolCallId = try c.decodeIfPresent(String.self, forKey: .toolCallId)
        activityType = try c.decodeIfPresent(String.self, forKey: .activityType)
        if activityType == "hermes-browser-live" {
            browserLiveContent = try? c.decodeIfPresent(BrowserLiveContent.self, forKey: .activityContent)
            activityContent = nil
        } else {
            activityContent = try? c.decodeIfPresent(ActivityContent.self, forKey: .activityContent)
            browserLiveContent = nil
        }
        contentPending = try c.decodeIfPresent(Bool.self, forKey: .contentPending)
        reactions = try c.decodeIfPresent([HistoryReaction].self, forKey: .reactions)
        tone = try c.decodeIfPresent(String.self, forKey: .tone)
        summary = try c.decodeIfPresent(String.self, forKey: .summary)
        detail = try c.decodeIfPresent(String.self, forKey: .detail)
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encodeIfPresent(id, forKey: .id)
        try c.encodeIfPresent(role, forKey: .role)
        try c.encodeIfPresent(content, forKey: .content)
        try c.encodeIfPresent(ts, forKey: .ts)
        try c.encodeIfPresent(toolCalls, forKey: .toolCalls)
        try c.encodeIfPresent(toolCallId, forKey: .toolCallId)
        try c.encodeIfPresent(activityType, forKey: .activityType)
        if let browserLiveContent {
            try c.encode(browserLiveContent, forKey: .activityContent)
        } else {
            try c.encodeIfPresent(activityContent, forKey: .activityContent)
        }
        try c.encodeIfPresent(contentPending, forKey: .contentPending)
        try c.encodeIfPresent(reactions, forKey: .reactions)
        try c.encodeIfPresent(tone, forKey: .tone)
        try c.encodeIfPresent(summary, forKey: .summary)
        try c.encodeIfPresent(detail, forKey: .detail)
    }
}

public struct HistoryReaction: Codable, Equatable, Sendable {
    public let emoji: String?
    public let author: String?
}

public struct ToolResultResponse: Codable, Equatable, Sendable {
    public let content: String?
}

public struct HistoryToolCall: Codable, Equatable, Sendable {
    public struct Function: Codable, Equatable, Sendable {
        public let name: String?
        public let arguments: String?
    }

    public let id: String?
    public let type: String?
    public let function: Function?
}

public struct ActivityContent: Codable, Equatable, Sendable {
    public let status: String?
    public let html: String?
    public let css: String?
    public let jsFunctions: [String: String]?
    public let jsExpressions: [String: String]?
    public let initialHeight: Double?
    public let placeholderMessages: [String]?
    public let error: String?

    public init(status: String? = nil, html: String? = nil, css: String? = nil, jsFunctions: [String: String]? = nil, jsExpressions: [String: String]? = nil, initialHeight: Double? = nil, placeholderMessages: [String]? = nil, error: String? = nil) {
        self.status = status
        self.html = html
        self.css = css
        self.jsFunctions = jsFunctions
        self.jsExpressions = jsExpressions
        self.initialHeight = initialHeight
        self.placeholderMessages = placeholderMessages
        self.error = error
    }
}

public struct BrowserLiveContent: Codable, Equatable, Sendable {
    public let sessionId: String
    public let active: Bool
    public let interactive: Bool?
    public let label: String?
    public let url: String?
    public let title: String?
    public let success: Bool?
    public let width: Int?
    public let height: Int?
    public let frameUrl: String?
    public let statusUrl: String?
    public let inputUrl: String?
    public let snapshotUrl: String?

    public init(
        sessionId: String = "latest",
        active: Bool = false,
        interactive: Bool? = true,
        label: String? = nil,
        url: String? = nil,
        title: String? = nil,
        success: Bool? = nil,
        width: Int? = nil,
        height: Int? = nil,
        frameUrl: String? = nil,
        statusUrl: String? = nil,
        inputUrl: String? = nil,
        snapshotUrl: String? = nil
    ) {
        self.sessionId = sessionId
        self.active = active
        self.interactive = interactive
        self.label = label
        self.url = url
        self.title = title
        self.success = success
        self.width = width
        self.height = height
        self.frameUrl = frameUrl
        self.statusUrl = statusUrl
        self.inputUrl = inputUrl
        self.snapshotUrl = snapshotUrl
    }
}

public struct SteerResponse: Codable, Equatable, Sendable {
    public let status: String?
    public let reason: String?
}

public struct OKResponse: Codable, Equatable, Sendable {
    public let ok: Bool?
}

public struct PromptResponse: Codable, Equatable, Sendable {
    public let status: String?
    public let promptId: String?
    public let resolved: Int?

    enum CodingKeys: String, CodingKey { case status, resolved; case promptId = "prompt_id" }
}

public struct ModelOptionsResponse: Codable, Equatable, Sendable {
    public let providers: [ModelProvider]?
    public let model: String?
    public let provider: String?
}

public struct FusionModel: Codable, Equatable, Sendable {
    public let model: String
    public let provider: String
    public init(model: String, provider: String) { self.model = model; self.provider = provider }
}

public struct FusionDefaults: Codable, Equatable, Sendable {
    public let lead: FusionModel
    public let sidekick: FusionModel
}

public struct FusionStatus: Codable, Equatable, Sendable {
    public let available: Bool
    public let defaults: FusionDefaults?
}

public struct ReasoningCapabilities: Codable, Equatable, Sendable {
    public let reasoning: Bool?
    public let reasoning_efforts: [String]?
    public let can_disable_reasoning: Bool?

    public static func choices(_ caps: Self?) -> [String] {
        if caps?.reasoning == false { return [] }
        let ladder = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"]
        var seen = Set<String>()
        let declared = (caps?.reasoning_efforts ?? []).map { $0.lowercased() }
            .filter { ladder.contains($0) && seen.insert($0).inserted }
        return (declared.isEmpty ? ladder : declared).filter { $0 != "none" || caps?.can_disable_reasoning != false }
    }
}

public struct ModelProvider: Codable, Equatable, Sendable {
    public let slug: String?
    public let name: String?
    public let models: [String]?
    /// Optional display names keyed by model value (agents can return values that are not human-readable).
    public let names: [String: String]?
    public let isCurrent: Bool?
    public let warning: String?

    public let capabilities: [String: ReasoningCapabilities]?

    public func reasoningChoices(for model: String) -> [String] {
        let base = model.hasSuffix("-900k") ? String(model.dropLast(5)) : model
        return ReasoningCapabilities.choices(capabilities?[model] ?? capabilities?[base])
    }

    enum CodingKeys: String, CodingKey { case slug, name, models, names, warning, capabilities; case isCurrent = "is_current" }
}

public struct ModelChangeResponse: Codable, Equatable, Sendable {
    public let status: String?
    public let ok: Bool?
    public let error: String?
    public let confirm: String?
    public let confirmRequired: Bool?
    public let confirmMessage: String?
    public let sessionId: String?
    public let operation: String?
    public let revision: Int?
    public let model: String?
    public let provider: String?
    public let info: [String: JSONValue]?

    enum CodingKeys: String, CodingKey {
        case sessionId = "session_id"
        case operation, revision, model, provider, info, status, ok, error, confirm
        case confirmRequired = "confirm_required"
        case confirmMessage = "confirm_message"
    }
}

public struct UploadResponse: Codable, Equatable, Sendable {
    public let id: String?
    public let size: Int?
}

public struct BotsResponse: Codable, Equatable, Sendable {
    public let bots: [BotSummary]?
}

public struct BotSummary: Codable, Equatable, Sendable {
    public let name: String?
    public let title: String?
    public let description: String?
    public let model: String?
    public let isDefault: Bool?
    public let canonicalId: String?
    public let preview: String?
}

public struct RPCResponse<Result: Codable & Equatable & Sendable>: Codable, Equatable, Sendable {
    public let result: Result?
}

public struct SlashCompletions: Codable, Equatable, Sendable {
    public struct Item: Codable, Equatable, Sendable {
        public let text: String?
        public let display: String?
        public let meta: String?
        public let kind: String?
    }

    public let items: [Item]?
    public let replaceFrom: Int?

    enum CodingKeys: String, CodingKey { case items; case replaceFrom = "replace_from" }
}

public struct SlashResult: Codable, Equatable, Sendable {
    public let output: String?
    public let warning: String?
    public let type: String?
    public let target: String?
    public let message: String?
    public let notice: String?
    public let display: String?
    public let name: String?
    public let status: String?
}

public struct AgentsResponse: Codable, Equatable, Sendable {
    public let agents: [AgentSummary]?
    public let projects: [ProjectSummary]?
}

public struct AgentSummary: Codable, Equatable, Sendable {
    public let id: String?
    public let name: String?
    public let available: Bool?
    public let note: String?
    public let source: String?
}

public struct ProjectSummary: Codable, Equatable, Sendable {
    public let name: String?
}

public struct AgentThreadsResponse: Codable, Equatable, Sendable {
    public let threads: [AgentThread]?
}

public struct AgentThread: Codable, Equatable, Sendable {
    public let threadId: String?
    public let agent: String?
    public let transport: String?
    public let title: String?
    public let updatedAt: Double?
    public let project: String?
    public let running: Bool?
}

public struct ThreadsResponse: Codable, Equatable, Sendable {
    public let threads: [ThreadRecord]?
}

public struct ThreadRecord: Codable, Equatable, Sendable {
    public let threadId: String?
    public let sessionId: String?
    public let createdAt: Double?
    public let title: String?
    public let profile: String?
    public let told: Bool?
    public let agent: String?
    public let cwd: String?
    public let acpSessionId: String?
    public let updatedAt: Double?
    public let profileConnected: Bool?
}

// ── Providers & models management ────────────────────────────────────────────
// Shapes of /api/providers* — the bridge normalises the gateway's inventory.

public struct ProviderInventory: Codable, Equatable, Sendable {
    public let providers: [ProviderInventoryRow]?
    public let model: String?
    public let provider: String?
}

public struct ProviderInventoryRow: Codable, Equatable, Sendable {
    public let slug: String
    public let name: String
    public let authenticated: Bool?
    public let models: [String]?
    public let modelCount: Int?
    public let isDefault: Bool?
    public let isUserDefined: Bool?
    public let authType: String?
    public let keyEnv: String?
    public let source: String?
    public let warning: String?
    public let apiUrl: String?
}

public struct ProviderRowResponse: Codable, Equatable, Sendable {
    public let provider: ProviderInventoryRow?
}

public struct CustomEndpoint: Codable, Equatable, Sendable {
    public let name: String
    public let baseUrl: String?
    public let keyEnv: String?
    public let model: String?

    public init(name: String, baseUrl: String? = nil, keyEnv: String? = nil, model: String? = nil) {
        self.name = name
        self.baseUrl = baseUrl
        self.keyEnv = keyEnv
        self.model = model
    }

    enum CodingKeys: String, CodingKey { case name, model; case baseUrl = "base_url"; case keyEnv = "key_env" }
}

public struct CustomEndpointsResponse: Codable, Equatable, Sendable {
    public let providers: [CustomEndpoint]?
}

public struct FallbackEntry: Codable, Equatable, Sendable {
    public let provider: String
    public let model: String
    public let keyEnv: String?

    public init(provider: String, model: String, keyEnv: String? = nil) {
        self.provider = provider
        self.model = model
        self.keyEnv = keyEnv
    }

    enum CodingKeys: String, CodingKey { case provider, model; case keyEnv = "key_env" }
}

public struct FallbackResponse: Codable, Equatable, Sendable {
    public let providers: [FallbackEntry]?
}

public struct DefaultModelResponse: Codable, Equatable, Sendable {
    public let ok: Bool?
}
