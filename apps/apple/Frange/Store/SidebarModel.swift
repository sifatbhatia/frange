import Foundation
import FrangeKit
import Observation

@MainActor @Observable
final class SidebarModel {
    var search = ""
    private(set) var sessions: [SessionSummary] = []
    private(set) var bots: [BotSummary] = []
    private(set) var botPresence: [String: BotPresenceState] = [:]
    private(set) var agents: [AgentSummary] = []
    private(set) var projects: [ProjectSummary] = []
    private(set) var agentThreads: [AgentThread] = []
    private(set) var cursor: String?
    private(set) var loading = false
    var error: String?

    private let client: BridgeClient
    private var searchVersion = UUID()
    private var loadedQuery: String?
    private var paged = false
    private var lastPresenceProbe: Date = .distantPast
    @ObservationIgnored private var catalogueInFlight = false
    @ObservationIgnored private var sseDown = true

    init(client: BridgeClient) {
        self.client = client
    }

    // MARK: - Single sync owner (I4)

    /// Push-first sync via `/api/frange/events` with a quiet 60s backstop, owned here so both
    /// shells share one scheduler. The view's `.task(id: scenePhase)` owns cancellation: this
    /// method runs until that task is cancelled, and restarts when the scene becomes active.
    func runSync(chat: ChatModel) async {
        if bots.isEmpty { await refreshCatalogue() }
        sseDown = true
        async let push: Void = runPushLoop(chat: chat)
        async let backstop: Void = runBackstopLoop()
        _ = await (push, backstop)
    }

    private func runPushLoop(chat: ChatModel) async {
        var backoff: UInt64 = 2
        while !Task.isCancelled {
            do {
                try await client.streamFrangeEvents { kind in
                    self.sseDown = false
                    switch kind {
                    case "resync":
                        Task { await self.refreshCatalogue() }
                        fallthrough
                    case "sessions":
                        Task {
                            await self.searchSessions(debounce: false)
                            await chat.updateTitle(from: self.sessions)
                            await chat.refreshRemoteActivity()
                        }
                    case "bots":
                        Task { await self.refreshCatalogue() }
                    case "presence":
                        Task { await self.refreshBotPresence(force: true) }
                    default:
                        break
                    }
                }
                sseDown = true
                backoff = 2
            } catch {
                // Older bridge or transient disconnect: back off quietly.
                sseDown = true
            }
            try? await Task.sleep(for: .seconds(backoff))
            backoff = min(backoff * 2, 30)
        }
    }

    private func runBackstopLoop() async {
        while !Task.isCancelled {
            try? await Task.sleep(for: .seconds(60))
            if Task.isCancelled { break }
            // The backstop only polls while the push stream is down.
            guard sseDown else { continue }
            async let cat: Void = refreshCatalogue()
            async let ses: Void = searchSessions(debounce: false)
            _ = await (cat, ses)
        }
    }

    func searchSessions(debounce: Bool = true) async {
        let version = UUID()
        searchVersion = version
        loading = true
        defer { if searchVersion == version { loading = false } }
        let query = search.trimmingCharacters(in: .whitespacesAndNewlines)
        do {
            if debounce { try await Task.sleep(for: .milliseconds(250)) }
            let page = try await client.sessions(query: query)
            try Task.checkCancellation()
            guard searchVersion == version else { return }
            let first = page.sessions ?? []
            if loadedQuery == query && paged {
                sessions = Self.unique(first + sessions)
            } else {
                sessions = Self.unique(first)
                cursor = page.nextCursor
                paged = false
            }
            loadedQuery = query
            error = nil
        } catch is CancellationError {
        } catch {
            if searchVersion == version, !Task.isCancelled { self.error = BridgeFailure.friendly(error, host: client.host) }
        }
    }

    func loadMore() async {
        guard !loading, let cursor, let loadedQuery else { return }
        let version = searchVersion
        loading = true
        defer { if searchVersion == version { loading = false } }
        do {
            let page = try await client.sessions(query: loadedQuery, cursor: cursor)
            try Task.checkCancellation()
            guard searchVersion == version else { return }
            sessions = Self.unique(sessions + (page.sessions ?? []))
            self.cursor = page.nextCursor == cursor ? nil : page.nextCursor
            paged = true
            error = nil
        } catch is CancellationError {
        } catch {
            if searchVersion == version, !Task.isCancelled { self.error = BridgeFailure.friendly(error, host: client.host) }
        }
    }

    func refreshCatalogue() async {
        // One catalogue fetch at a time: initial load, push and backstop can all ask at once.
        if catalogueInFlight { return }
        catalogueInFlight = true
        defer { catalogueInFlight = false }
        async let bots = try? client.bots()
        async let agents = try? client.agents()
        async let threads = try? client.agentThreads()
        if let result = await bots {
            self.bots = result.bots ?? []
            Task { await refreshBotPresence() }
        }
        if let result = await agents {
            self.agents = result.agents ?? []
            projects = result.projects ?? []
        }
        if let result = await threads { agentThreads = result.threads ?? [] }
    }

    func refreshAgentThreads() async {
        if let result = try? await client.agentThreads() { agentThreads = result.threads ?? [] }
    }

    func refreshBotPresence(force: Bool = false) async {
        let targets = bots.compactMap { bot -> BotPresenceTarget? in
            guard let name = bot.name, !name.isEmpty else { return nil }
            return BotPresenceTarget(profile: name, canonicalId: bot.canonicalId)
        }
        guard !targets.isEmpty else { return }
        let now = Date()
        if !force && now.timeIntervalSince(lastPresenceProbe) < 30 { return }
        lastPresenceProbe = now
        let service = BotPresenceService(client: client)
        botPresence = await service.readMany(targets, allowColdOpen: false)
    }

    /// Returns false and sets `error` when the bridge refuses.
    @discardableResult
    func deleteSession(_ id: String) async -> Bool {
        do {
            try await client.deleteSession(id)
            sessions = sessions.filter { $0.id != id }
            agentThreads = agentThreads.filter { $0.threadId != id }
            await searchSessions(debounce: false)
            await refreshAgentThreads()
            return true
        } catch {
            self.error = BridgeFailure.friendly(error, host: client.host)
            return false
        }
    }

    private static func unique(_ rows: [SessionSummary]) -> [SessionSummary] {
        var ids: Set<String> = []
        return rows.filter { row in row.id.map { !$0.isEmpty && ids.insert($0).inserted } ?? false }
    }
}
