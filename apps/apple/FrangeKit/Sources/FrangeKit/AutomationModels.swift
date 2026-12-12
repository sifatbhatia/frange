import Foundation

public struct AutomationSourceStatus: Equatable, Sendable {
    public let available: Bool
    public let mode: String
    public let scoped: String?
    public let gatewayRunning: Bool?
    public let error: String?
}

public struct KanbanBoardSummary: Equatable, Sendable, Identifiable {
    public let slug: String
    public let name: String
    public let description: String
    public let archived: Bool
    public let taskCount: Int
    public let archivedCount: Int
    public let error: String?
    public var id: String { slug }
}

public struct KanbanTaskRunSummary: Equatable, Sendable, Identifiable {
    public let id: Int
    public let profile: String?
    public let status: String
    public let outcome: String?
    public let startedAt: Int64
    public let endedAt: Int64?
    public let summary: String?
    public let error: String?

    public var header: String {
        if let profile, !profile.isEmpty { return "Run #\(id) · \(profile) · \(status)" }
        return "Run #\(id) · \(status)"
    }

    public var detail: String {
        if let error, !error.isEmpty { return error }
        if let summary, !summary.isEmpty { return summary }
        return outcome ?? "No summary recorded."
    }
}

public struct AutomationItem: Equatable, Sendable, Identifiable {
    public let kind: String
    public let id: String
    public let title: String
    public let group: String
    public let needsAttention: Bool
    public let jobId: String?
    public let enabled: Bool
    public let state: String?
    public let schedule: String?
    public let repeatSpec: String?
    public let deliver: String?
    public let nextRunAt: String?
    public let lastRunAt: String?
    public let lastStatus: String?
    public let lastError: String?
    public let promptPreview: String?
    public let skills: [String]
    public let continuity: Bool
    public let scopedProfile: String?
    public let boardSlug: String?
    public let boardName: String?
    public let taskId: String?
    public let kanbanStatus: String?
    public let assignee: String?
    public let priority: Int
    public let consecutiveFailures: Int
    public let lastFailureError: String?
    public let blockKind: String?
    public let parentIds: [String]
    public let childIds: [String]
    public let sessionId: String?

    public var isCron: Bool { kind.lowercased() == "cron" }
    public var isKanban: Bool { kind.lowercased() == "kanban" }
    public var sourceBadge: String {
        if isCron { return "CRON" }
        if let boardName, !boardName.isEmpty { return "KANBAN · \(boardName.uppercased())" }
        return "KANBAN"
    }
    public var statusBadge: String { isCron ? (enabled ? "scheduled" : "paused") : (kanbanStatus ?? "todo") }
    public var toggleLabel: String { enabled ? "Pause" : "Resume" }

    public var subtitle: String {
        if isCron {
            var parts: [String] = []
            if let schedule, !schedule.isEmpty { parts.append(schedule) }
            if let deliver, !deliver.isEmpty { parts.append("deliver: \(deliver)") }
            if let lastError, !lastError.isEmpty { parts.append("error: \(lastError)") }
            else if let lastStatus, !lastStatus.isEmpty { parts.append("last: \(lastStatus)") }
            return parts.joined(separator: "  ·  ")
        } else {
            var parts: [String] = [kanbanStatus ?? "todo"]
            if kanbanStatus?.lowercased() == "scheduled" { parts.append("queued (no timer)") }
            if let assignee, !assignee.isEmpty { parts.append("@\(assignee)") }
            if !parentIds.isEmpty { parts.append("\(parentIds.count) parent(s)") }
            if !childIds.isEmpty { parts.append("\(childIds.count) child(ren)") }
            if let lastFailureError, !lastFailureError.isEmpty { parts.append("err: \(lastFailureError)") }
            return parts.joined(separator: "  ·  ")
        }
    }
}

public struct KanbanTaskDetail: Equatable, Sendable {
    public let base: AutomationItem
    public let body: String?
    public let result: String?
    public let createdBy: String?
    public let workspaceKind: String
    public let branchName: String?
    public let modelOverride: String?
    public let providerOverride: String?
    public let skills: [String]
    public let runs: [KanbanTaskRunSummary]
}

public struct AutomationSnapshot: Equatable, Sendable {
    public let items: [AutomationItem]
    public let cronSource: AutomationSourceStatus
    public let kanbanSource: AutomationSourceStatus
    public let boards: [KanbanBoardSummary]
}

public enum AutomationParser {
    private static func str(_ v: JSONValue?) -> String? {
        guard let s = v?.string, !s.isEmpty else { return nil }
        return s
    }

    private static func strList(_ v: JSONValue?) -> [String] {
        (v?.array ?? []).compactMap { str($0) }
    }

    public static func parseSnapshot(_ root: JSONValue?) -> AutomationSnapshot {
        let obj = root?.object
        let items = (obj?["items"]?.array ?? []).compactMap { parseItem($0.object) }
        let sources = obj?["sources"]?.object
        let cronSource = parseSource(sources?["cron"], defaultMode: "gateway")
        let kanbanSource = parseSource(sources?["kanban"], defaultMode: "local-readonly")
        let boards: [KanbanBoardSummary] = (obj?["boards"]?.array ?? []).compactMap { el in
            guard let b = el.object else { return nil }
            let slug = str(b["slug"]) ?? ""
            return KanbanBoardSummary(
                slug: slug,
                name: str(b["name"]) ?? slug,
                description: str(b["description"]) ?? "",
                archived: b["archived"]?.bool ?? false,
                taskCount: Int(b["taskCount"]?.number ?? 0),
                archivedCount: Int(b["archivedCount"]?.number ?? 0),
                error: str(b["error"])
            )
        }
        return AutomationSnapshot(items: items, cronSource: cronSource, kanbanSource: kanbanSource, boards: boards)
    }

    public static func parseKanbanTaskDetail(_ root: JSONValue?) -> KanbanTaskDetail? {
        guard let obj = root?.object, let base = parseItem(obj) else { return nil }
        let runs: [KanbanTaskRunSummary] = (obj["runs"]?.array ?? []).compactMap { el in
            guard let r = el.object else { return nil }
            return KanbanTaskRunSummary(
                id: Int(r["id"]?.number ?? 0),
                profile: str(r["profile"]),
                status: str(r["status"]) ?? "",
                outcome: str(r["outcome"]),
                startedAt: Int64(r["startedAt"]?.number ?? 0),
                endedAt: r["endedAt"]?.number.map(Int64.init),
                summary: str(r["summary"]),
                error: str(r["error"])
            )
        }
        return KanbanTaskDetail(
            base: base,
            body: str(obj["body"]),
            result: str(obj["result"]),
            createdBy: str(obj["createdBy"]),
            workspaceKind: str(obj["workspaceKind"]) ?? "scratch",
            branchName: str(obj["branchName"]),
            modelOverride: str(obj["modelOverride"]),
            providerOverride: str(obj["providerOverride"]),
            skills: strList(obj["skills"]),
            runs: runs
        )
    }

    public static func filterByGroup(_ items: [AutomationItem], group: String) -> [AutomationItem] {
        let g = group.lowercased()
        if g.isEmpty || g == "all" { return items }
        if g == "needs_you" {
            return items.filter { $0.group.lowercased() == "needs_you" || $0.needsAttention }
        }
        return items.filter { $0.group.lowercased() == g }
    }

    public static func buildSourceSummary(_ snapshot: AutomationSnapshot) -> String {
        var parts: [String] = []
        if snapshot.cronSource.available {
            let scope = snapshot.cronSource.scoped.map { "profile \($0)" } ?? "launch-profile store"
            parts.append("Cron: \(scope)")
        } else {
            parts.append("Cron unavailable (\(snapshot.cronSource.error ?? "unknown error"))")
        }
        if snapshot.kanbanSource.available {
            let archivedTotal = snapshot.boards.reduce(0) { $0 + $1.archivedCount }
            let errBoards = snapshot.boards.filter { $0.error != nil }.count
            var kb = "Kanban (local read-only): \(snapshot.boards.count) board(s)"
            if archivedTotal > 0 { kb += ", \(archivedTotal) archived" }
            if errBoards > 0 { kb += ", \(errBoards) unreadable" }
            parts.append(kb)
        } else {
            parts.append("Kanban unavailable (\(snapshot.kanbanSource.error ?? "local host only"))")
        }
        return parts.joined(separator: "  ·  ")
    }

    private static func parseItem(_ obj: [String: JSONValue]?) -> AutomationItem? {
        guard let obj, let kind = str(obj["kind"]), let id = str(obj["id"]) else { return nil }
        return AutomationItem(
            kind: kind,
            id: id,
            title: str(obj["title"]) ?? id,
            group: str(obj["group"]) ?? "paused",
            needsAttention: obj["needsAttention"]?.bool ?? false,
            jobId: cronJobId(obj),
            enabled: obj["enabled"]?.bool ?? false,
            state: str(obj["state"]),
            schedule: str(obj["schedule"]),
            repeatSpec: str(obj["repeat"]),
            deliver: str(obj["deliver"]),
            nextRunAt: str(obj["nextRunAt"]),
            lastRunAt: str(obj["lastRunAt"]),
            lastStatus: str(obj["lastStatus"]),
            lastError: str(obj["lastError"]),
            promptPreview: str(obj["promptPreview"]),
            skills: strList(obj["skills"]),
            continuity: obj["continuity"]?.bool ?? false,
            scopedProfile: str(obj["scopedProfile"]),
            boardSlug: str(obj["boardSlug"]),
            boardName: str(obj["boardName"]),
            taskId: str(obj["taskId"]),
            kanbanStatus: str(obj["status"]),
            assignee: str(obj["assignee"]),
            priority: Int(obj["priority"]?.number ?? 0),
            consecutiveFailures: Int(obj["consecutiveFailures"]?.number ?? 0),
            lastFailureError: str(obj["lastFailureError"]),
            blockKind: str(obj["blockKind"]),
            parentIds: strList(obj["parentIds"]),
            childIds: strList(obj["childIds"]),
            sessionId: str(obj["sessionId"])
        )
    }

    /// Accept the unified field plus native/gateway aliases without treating a display name as an id.
    private static func cronJobId(_ obj: [String: JSONValue]) -> String? {
        if let value = str(obj["jobId"]) ?? str(obj["job_id"]) { return value }
        if let raw = obj["raw"]?.object {
            if let value = str(raw["job_id"]) ?? str(raw["id"]) { return value }
        }
        guard let id = str(obj["id"]), id.hasPrefix("cron:") else { return nil }
        return String(id.dropFirst(5))
    }

    private static func parseSource(_ v: JSONValue?, defaultMode: String) -> AutomationSourceStatus {
        let obj = v?.object
        return AutomationSourceStatus(
            available: obj?["available"]?.bool ?? false,
            mode: str(obj?["mode"]) ?? defaultMode,
            scoped: str(obj?["scoped"]),
            gatewayRunning: obj?["gatewayRunning"]?.bool,
            error: str(obj?["error"])
        )
    }
}
