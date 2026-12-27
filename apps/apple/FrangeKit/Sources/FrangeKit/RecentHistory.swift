import Foundation

/// A bridge client's transient history for display while the authoritative open runs.
public actor RecentHistory {
    private struct Entry {
        let session: String
        let thread: String?
        let expiry: ContinuousClock.Instant
        let messages: [HistoryMessage]
    }

    private var entries: [Entry] = []

    public init() {}

    public func remove(_ id: String) {
        entries.removeAll { $0.session == id || $0.thread == id }
    }

    public func remember(_ result: OpenThreadResponse, session: String, now: ContinuousClock.Instant = .now) {
        remove(session)
        guard result.offlineFallback != true, let history = result.messages, !history.isEmpty else { return }
        let messages = Array(history.suffix(60))
        guard let data = try? JSONEncoder().encode(messages), data.count <= 512_000 else { return }
        if entries.count >= 8 { entries.removeFirst() }
        entries.append(Entry(session: session, thread: result.threadId,
                             expiry: now.advanced(by: .seconds(1800)), messages: messages))
    }

    public func preview(_ session: String, now: ContinuousClock.Instant = .now) -> [HistoryMessage]? {
        entries.removeAll { $0.expiry <= now }
        return entries.first { $0.session == session }?.messages
    }
}
