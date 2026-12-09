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
    /// A tool output the bridge holds but left out of the history; fetched when its entry opens.
    public let contentPending: Bool?
    public let reactions: [HistoryReaction]?
    /// role "system": "machinery" — a gateway-injected notice, never something the user typed.
    public let tone: String?
    /// role "system": the single dim line that renders collapsed.
    public let summary: String?
    /// role "system": the full raw payload, shown only when the row is expanded.
    public let detail: String?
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

public struct ModelProvider: Codable, Equatable, Sendable {
    public let slug: String?
    public let name: String?
    public let models: [String]?
    /// Optional display names keyed by model value (agents can return values that are not human-readable).
    public let names: [String: String]?
    public let isCurrent: Bool?
    public let warning: String?

    enum CodingKeys: String, CodingKey { case slug, name, models, names, warning; case isCurrent = "is_current" }
}

public struct ModelChangeResponse: Codable, Equatable, Sendable {
    public let sessionId: String?
    public let operation: String?
    public let revision: Int?
    public let model: String?
    public let provider: String?
    public let info: [String: JSONValue]?

    enum CodingKeys: String, CodingKey {
        case sessionId = "session_id"
        case operation, revision, model, provider, info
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
