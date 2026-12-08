import Foundation

/// One truthful typing indicator row at the tail of a room transcript.
public struct RoomTypingIndicator: Equatable, Sendable, Identifiable {
    public let id: String
    public let memberId: String
    public let displayName: String
    public let colorIndex: Int?
    public let label: String

    public init(id: String, memberId: String, displayName: String, colorIndex: Int?, label: String) {
        self.id = id
        self.memberId = memberId
        self.displayName = displayName
        self.colorIndex = colorIndex
        self.label = label
    }
}

/// Presentation-only human-cadence controller for group rooms:
///  - Initial open and scrollback history (`seq <= openWatermarkSeq`) render instantly.
///  - Non-member rows (user messages, system notices, round dividers, approvals) render instantly.
///  - Live committed member replies (`seq > openWatermarkSeq`) serialize through a FIFO queue
///    in strict `seq` order with a short length-scaled stagger (350ms..1800ms), or 0ms when
///    reduced motion is enabled.
///  - Typing indicators combine the head of the reveal queue with live `groups.state` working presence.
public struct RoomCadenceQueue: Sendable {
    public static let baseDelayMs: Int = 350
    public static let minDelayMs: Int = 350
    public static let maxDelayMs: Int = 1800
    public static let msPerChar: Int = 3

    public var reducedMotion: Bool
    public private(set) var openWatermarkSeq: Int64 = 0

    private var revealedKeys: Set<String> = []
    private var pending: [(key: String, row: RoomTranscriptRow)] = []
    private var pendingKeys: Set<String> = []

    public init(reducedMotion: Bool = false) {
        self.reducedMotion = reducedMotion
    }

    public var hasPending: Bool { !pending.isEmpty }
    public var pendingCount: Int { pending.count }

    public mutating func markInitialOpen(_ entries: [(String, RoomTranscriptRow)]) {
        pending.removeAll()
        pendingKeys.removeAll()
        revealedKeys.removeAll()
        var maxSeq: Int64 = 0
        for (key, row) in entries {
            revealedKeys.insert(key)
            if let s = row.seq, s > maxSeq { maxSeq = s }
        }
        openWatermarkSeq = maxSeq
    }

    public mutating func ingestHistory(_ entries: [(String, RoomTranscriptRow)]) {
        for (key, _) in entries {
            revealedKeys.insert(key)
        }
    }

    @discardableResult
    public mutating func ingestLive(_ entries: [(String, RoomTranscriptRow)]) -> Bool {
        let ordered = entries.sorted { ($0.1.seq ?? Int64.max) < ($1.1.seq ?? Int64.max) }
        var enqueued = false
        for (key, row) in ordered {
            if revealedKeys.contains(key) || pendingKeys.contains(key) { continue }
            let isMemberReply = row.role == "assistant" && !Self.isApproval(row)
            let isLiveTail = (row.seq ?? 0) > openWatermarkSeq
            if reducedMotion || !isMemberReply || !isLiveTail {
                revealedKeys.insert(key)
            } else {
                pending.append((key, row))
                pendingKeys.insert(key)
                enqueued = true
            }
        }
        return enqueued
    }

    public func isHidden(_ key: String) -> Bool {
        pendingKeys.contains(key)
    }

    public func nextDelayMs() -> Int {
        guard let head = pending.first, !reducedMotion else { return 0 }
        let len = head.row.content?.count ?? 0
        let raw = Self.baseDelayMs + len * Self.msPerChar
        return min(Self.maxDelayMs, max(Self.minDelayMs, raw))
    }

    @discardableResult
    public mutating func revealNext() -> RoomTranscriptRow? {
        guard !pending.isEmpty else { return nil }
        let head = pending.removeFirst()
        pendingKeys.remove(head.key)
        revealedKeys.insert(head.key)
        return head.row
    }

    public func typingIndicators(presence: [RoomPresenceEntry]) -> [RoomTypingIndicator] {
        var out: [RoomTypingIndicator] = []
        var seen: Set<String> = []

        if let head = pending.first?.row {
            let memberId = head.speaker?.memberId ?? head.speaker?.handle ?? head.id ?? "member"
            let name = head.speaker?.displayName ?? head.speaker?.handle ?? memberId
            if seen.insert(memberId.lowercased()).inserted {
                out.append(RoomTypingIndicator(
                    id: "typing:\(memberId)",
                    memberId: memberId,
                    displayName: name,
                    colorIndex: head.speaker?.colorIndex,
                    label: "\(name) is typing…"
                ))
            }
        }

        for entry in presence {
            let status = (entry.status ?? "").lowercased()
            guard status == "running" || status == "queued" else { continue }
            let memberId = (entry.memberId?.isEmpty == false ? entry.memberId : nil) ?? entry.speaker?.memberId ?? ""
            guard !memberId.isEmpty, seen.insert(memberId.lowercased()).inserted else { continue }
            let name = entry.speaker?.displayName ?? entry.speaker?.handle ?? memberId
            let tool = entry.tool?.isEmpty == false ? entry.tool : nil
            let label = tool.map { "\(name) is typing · \($0)…" } ?? "\(name) is typing…"
            out.append(RoomTypingIndicator(
                id: "typing:\(memberId)",
                memberId: memberId,
                displayName: name,
                colorIndex: entry.speaker?.colorIndex,
                label: label
            ))
        }
        return out
    }

    private static func isApproval(_ row: RoomTranscriptRow) -> Bool {
        row.id?.hasPrefix("approval-") == true ||
            row.toolCalls?.contains { $0.function?.name == "hermes_prompt_approval" } == true
    }

    /// Mirrors gateway `resolve_mentions` so the composer tells the user who Round 0 will address.
    public static func addressingLabel(
        draft: String,
        members: [RoomMember],
        routing: String?,
        leadMemberId: String?
    ) -> String {
        var byHandle: [String: String] = [:]
        for m in members {
            if let h = (m.handle?.isEmpty == false ? m.handle : nil) ?? (m.profile?.isEmpty == false ? m.profile : nil) {
                byHandle[h.lowercased()] = h
            }
        }
        var everyone = false
        var mentioned: [String] = []
        var seen: Set<String> = []
        if let regex = try? NSRegularExpression(pattern: "@([A-Za-z0-9][A-Za-z0-9._:-]*)") {
            let ns = draft as NSString
            for match in regex.matches(in: draft, range: NSRange(location: 0, length: ns.length)) {
                let raw = ns.substring(with: match.range(at: 1))
                let lower = raw.lowercased()
                if lower == "all" || lower == "everyone" {
                    everyone = true
                } else if let canonical = byHandle[lower], seen.insert(lower).inserted {
                    mentioned.append(canonical)
                }
            }
        }
        if everyone { return "→ everyone (\(members.count))" }
        if !mentioned.isEmpty { return "→ " + mentioned.map { "@\($0)" }.joined(separator: ", ") }
        if routing == "auto" { return "→ auto" }
        if routing == "lead" {
            let lead = members.first { $0.memberId == leadMemberId }
            let leadHandle = lead?.handle ?? lead?.profile ?? leadMemberId
            if let leadHandle, !leadHandle.isEmpty { return "→ lead (@\(leadHandle))" }
        }
        return "→ everyone (\(members.count))"
    }
}
