import Foundation

/// Per-bot state the apps can prove. Unknown is explicit: idle is a positive answer, not a lack of data.
public enum BotPresenceState: String, Codable, Equatable, Sendable {
    case none
    case unknown
    case idle
    case working
    case needsAnswer
}

public struct BotSkillEntry: Equatable, Sendable, Identifiable {
    public let name: String
    public let enabled: Bool
    public var id: String { name }
    public var stateText: String { enabled ? "enabled" : "disabled" }

    public init(name: String, enabled: Bool) {
        self.name = name
        self.enabled = enabled
    }
}

public struct BotToolsetEntry: Equatable, Sendable, Identifiable {
    public let name: String
    public let label: String
    public let description: String
    public let toolCount: Int
    public let enabled: Bool
    public var id: String { name }
    public var title: String { label.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || label == name ? name : label }
    public var detail: String { "\(name)  ·  \(toolCount) tool\(toolCount == 1 ? "" : "s")  ·  \(enabled ? "enabled" : "disabled")" }
    public var hasDescription: Bool { !description.isEmpty && description != name }

    public init(name: String, label: String, description: String, toolCount: Int, enabled: Bool) {
        self.name = name
        self.label = label
        self.description = description
        self.toolCount = toolCount
        self.enabled = enabled
    }
}

public struct BotMcpServerEntry: Equatable, Sendable, Identifiable {
    public let name: String
    public let enabled: Bool
    public let transport: String
    public var id: String { name }
    public var detail: String {
        let t = transport.trimmingCharacters(in: .whitespacesAndNewlines)
        return "\(t.isEmpty ? "transport unknown" : t)  ·  \(enabled ? "enabled" : "disabled")"
    }

    public init(name: String, enabled: Bool, transport: String) {
        self.name = name
        self.enabled = enabled
        self.transport = transport
    }
}

public struct BotCronJob: Equatable, Sendable, Identifiable {
    public let id: String
    public let name: String
    public let schedule: String
    public let nextRunAt: String?
    public let lastStatus: String?
    public let lastRunAt: String?
    public let enabled: Bool?
    public let state: String?
    public let promptPreview: String?

    public var title: String { name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? id : name }
    public var paused: Bool { enabled == false || state?.lowercased() == "paused" }
    public var actionLabel: String { paused ? "resume" : "pause" }
    public var detail: String {
        var parts: [String] = []
        if !schedule.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { parts.append(schedule) }
        if paused {
            parts.append("paused")
        } else if let next = nextRunAt, !next.isEmpty {
            parts.append("next \(next)")
        } else {
            parts.append("enabled")
        }
        if let last = lastStatus, !last.isEmpty { parts.append("last \(last)") }
        return parts.joined(separator: "  ·  ")
    }

    public init(
        id: String,
        name: String,
        schedule: String,
        nextRunAt: String? = nil,
        lastStatus: String? = nil,
        lastRunAt: String? = nil,
        enabled: Bool? = nil,
        state: String? = nil,
        promptPreview: String? = nil
    ) {
        self.id = id
        self.name = name
        self.schedule = schedule
        self.nextRunAt = nextRunAt
        self.lastStatus = lastStatus
        self.lastRunAt = lastRunAt
        self.enabled = enabled
        self.state = state
        self.promptPreview = promptPreview
    }
}

public struct BotProfileDetail: Equatable, Sendable {
    public let name: String
    public let description: String
    public let soul: String
    public let modelProvider: String?
    public let modelDefault: String?
    public let toolsetsPinned: Bool
    public let skills: [BotSkillEntry]
    public let toolsets: [BotToolsetEntry]
    public let mcpServers: [BotMcpServerEntry]

    public init(
        name: String = "",
        description: String = "",
        soul: String = "",
        modelProvider: String? = nil,
        modelDefault: String? = nil,
        toolsetsPinned: Bool = false,
        skills: [BotSkillEntry] = [],
        toolsets: [BotToolsetEntry] = [],
        mcpServers: [BotMcpServerEntry] = []
    ) {
        self.name = name
        self.description = description
        self.soul = soul
        self.modelProvider = modelProvider
        self.modelDefault = modelDefault
        self.toolsetsPinned = toolsetsPinned
        self.skills = skills
        self.toolsets = toolsets
        self.mcpServers = mcpServers
    }
}

public struct BotThreadReference: Equatable, Sendable {
    public let threadId: String
    public let sessionId: String
    public let profile: String?
    public let createdAt: Double
    public let profileConnected: Bool

    public init(threadId: String, sessionId: String = "", profile: String? = nil, createdAt: Double = 0, profileConnected: Bool = true) {
        self.threadId = threadId
        self.sessionId = sessionId
        self.profile = profile
        self.createdAt = createdAt
        self.profileConnected = profileConnected
    }
}

public enum BotPresenceAccessKind: Equatable, Sendable {
    case unavailable
    case directThread
    case openBotFirst
}

public struct BotPresenceAccess: Equatable, Sendable {
    public let kind: BotPresenceAccessKind
    public let threadId: String?
    public let profileConnected: Bool

    public static let unavailable = BotPresenceAccess(kind: .unavailable, threadId: nil)

    public init(kind: BotPresenceAccessKind, threadId: String? = nil, profileConnected: Bool = true) {
        self.kind = kind
        self.threadId = threadId
        self.profileConnected = profileConnected
    }
}

public struct BotPresenceTarget: Equatable, Sendable {
    public let profile: String
    public let canonicalId: String?

    public init(profile: String, canonicalId: String?) {
        self.profile = profile
        self.canonicalId = canonicalId
    }
}

public enum BotDetailParser {
    private static func nonEmpty(_ s: String?) -> String? {
        guard let s else { return nil }
        return s.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : s
    }

    public static func parseProfile(_ result: JSONValue?) -> BotProfileDetail {
        guard let obj = result?.object else { return BotProfileDetail() }
        let model = obj["model"]?.object
        let skills: [BotSkillEntry] = (obj["skills"]?.array ?? []).compactMap { el in
            guard let row = el.object, let name = row["name"]?.string, !name.isEmpty else { return nil }
            return BotSkillEntry(name: name, enabled: row["enabled"]?.bool ?? true)
        }
        let toolsets: [BotToolsetEntry] = (obj["toolsets"]?.array ?? []).compactMap { el in
            guard let row = el.object, let name = row["name"]?.string, !name.isEmpty else { return nil }
            return BotToolsetEntry(
                name: name,
                label: row["label"]?.string ?? "",
                description: row["description"]?.string ?? "",
                toolCount: Int(row["tool_count"]?.number ?? 0),
                enabled: row["enabled"]?.bool ?? true
            )
        }
        let mcpServers: [BotMcpServerEntry] = (obj["mcp_servers"]?.array ?? []).compactMap { el in
            guard let row = el.object, let name = row["name"]?.string, !name.isEmpty else { return nil }
            return BotMcpServerEntry(
                name: name,
                enabled: row["enabled"]?.bool ?? true,
                transport: row["transport"]?.string ?? ""
            )
        }
        return BotProfileDetail(
            name: obj["name"]?.string ?? "",
            description: obj["description"]?.string ?? "",
            soul: obj["soul"]?.string ?? "",
            modelProvider: nonEmpty(model?["provider"]?.string),
            modelDefault: nonEmpty(model?["default"]?.string),
            toolsetsPinned: obj["toolsets_pinned"]?.bool ?? false,
            skills: skills,
            toolsets: toolsets,
            mcpServers: mcpServers
        )
    }

    public static func parseCronJobs(_ result: JSONValue?) -> [BotCronJob] {
        guard let obj = result?.object else { return [] }
        return (obj["jobs"]?.array ?? []).compactMap { el in
            guard let row = el.object else { return nil }
            let id = row["job_id"]?.string ?? ""
            let name = row["name"]?.string ?? ""
            guard !id.isEmpty || !name.isEmpty else { return nil }
            return BotCronJob(
                id: id,
                name: name,
                schedule: row["schedule"]?.string ?? "",
                nextRunAt: nonEmpty(row["next_run_at"]?.string),
                lastStatus: nonEmpty(row["last_status"]?.string),
                lastRunAt: nonEmpty(row["last_run_at"]?.string),
                enabled: row["enabled"]?.bool,
                state: nonEmpty(row["state"]?.string),
                promptPreview: nonEmpty(row["prompt_preview"]?.string)
            )
        }
    }

    public static func cronScoped(_ result: JSONValue?) -> String? {
        nonEmpty(result?.object?["scoped"]?.string)
    }

    public static func presenceFromResume(_ result: JSONValue?) -> BotPresenceState {
        guard let obj = result?.object else { return .unknown }
        func count(_ val: JSONValue?) -> Int {
            guard let val else { return 0 }
            switch val {
            case .null: return 0
            case let .array(arr): return arr.count
            case let .string(s): return s.isEmpty ? 0 : 1
            default: return 1
            }
        }
        if count(obj["prompts"]) > 0 || count(obj["open_requests"]) > 0 || count(obj["pending_connection"]) > 0 {
            return .needsAnswer
        }
        let running = (obj["running"]?.bool ?? false) || (obj["info"]?.object?["running"]?.bool ?? false)
        let admitted = (obj["pending"]?.array ?? []).contains { row in
            let status = row.object?["status"]?.string
            return status == "queued" || status == "started"
        }
        return (running || admitted) ? .working : .idle
    }

    public static func parseThreadReferences(_ records: [ThreadRecord]) -> [BotThreadReference] {
        records.compactMap { record in
            guard let tid = record.threadId, !tid.isEmpty else { return nil }
            return BotThreadReference(
                threadId: tid,
                sessionId: record.sessionId ?? "",
                profile: record.profile,
                createdAt: record.createdAt ?? 0,
                profileConnected: record.profileConnected ?? true
            )
        }
    }

    public static func selectPresenceAccess(
        profile: String,
        canonicalId: String?,
        threads: [BotThreadReference]
    ) -> BotPresenceAccess {
        if let cid = nonEmpty(canonicalId) {
            if let exact = threads.first(where: { $0.threadId == cid || $0.sessionId == cid }) {
                return BotPresenceAccess(kind: .directThread, threadId: exact.threadId, profileConnected: exact.profileConnected)
            }
        }
        if profile.lowercased() != "default" {
            let owned = threads
                .filter { $0.profile?.lowercased() == profile.lowercased() }
                .max(by: { $0.createdAt < $1.createdAt })
            if let owned {
                return BotPresenceAccess(kind: .directThread, threadId: owned.threadId, profileConnected: owned.profileConnected)
            }
        }
        if let cid = nonEmpty(canonicalId) {
            return BotPresenceAccess(kind: .openBotFirst, threadId: cid)
        }
        return .unavailable
    }

    public static func presenceLabel(_ state: BotPresenceState) -> String {
        switch state {
        case .working: return "working"
        case .needsAnswer: return "needs answer"
        case .idle: return "idle"
        case .unknown: return "presence unknown"
        case .none: return ""
        }
    }
}
