import Foundation
import FrangeKit
import Observation

@MainActor @Observable
final class SidebarModel {
    var search = ""
    private(set) var sessions: [SessionSummary] = []
    private(set) var bots: [BotSummary] = []
    private(set) var agents: [AgentSummary] = []
    private(set) var projects: [ProjectSummary] = []
    private(set) var agentThreads: [AgentThread] = []
    private(set) var cursor: String?
    private(set) var loading = false
    var error: String?

    private let client: BridgeClient?
    private var searchVersion = UUID()
    private var loadedQuery: String?
    private var paged = false

    init(client: BridgeClient?) {
        self.client = client
        if client == nil {
            bots = Demo.decode(BotsResponse.self, #"{"bots":[{"name":"coach","title":"Coach"},{"name":"research","title":"Research"},{"name":"writer","title":"Writer"}]}"#)?.bots ?? []
            let catalogue = Demo.decode(AgentsResponse.self, #"{"agents":[{"id":"codex","name":"Codex","available":true},{"id":"claude","name":"Claude Code","available":true}],"projects":[{"name":"Frange"}]}"#)
            agents = catalogue?.agents ?? []
            projects = catalogue?.projects ?? []
            agentThreads = Demo.decode(AgentThreadsResponse.self, #"{"threads":[{"threadId":"demo-agent","title":"Improve the app layout","agent":"codex"}]}"#)?.threads ?? []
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
            if let client {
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
            } else {
                let fixtures = Demo.decode(SessionsResponse.self, #"{"sessions":[{"id":"demo-1","title":"A weekend in Kyoto"},{"id":"demo-2","title":"Ideas for a calmer morning"},{"id":"demo-3","title":"Frange design notes"}]}"#)
                sessions = fixtures?.sessions?.filter { query.isEmpty || $0.title?.localizedCaseInsensitiveContains(query) == true } ?? []
            }
            loadedQuery = query
            error = nil
        } catch is CancellationError {
        } catch {
            if searchVersion == version, !Task.isCancelled { self.error = BridgeFailure.friendly(error) }
        }
    }

    func loadMore() async {
        guard !loading, let cursor, let client, let loadedQuery else { return }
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
            if searchVersion == version, !Task.isCancelled { self.error = BridgeFailure.friendly(error) }
        }
    }

    func refreshCatalogue() async {
        guard let client else { return }
        async let bots = try? client.bots()
        async let agents = try? client.agents()
        async let threads = try? client.agentThreads()
        if let result = await bots { self.bots = result.bots ?? [] }
        if let result = await agents {
            self.agents = result.agents ?? []
            projects = result.projects ?? []
        }
        if let result = await threads { agentThreads = result.threads ?? [] }
    }

    func refreshAgentThreads() async {
        if let client, let result = try? await client.agentThreads() { agentThreads = result.threads ?? [] }
    }

    private static func unique(_ rows: [SessionSummary]) -> [SessionSummary] {
        var ids: Set<String> = []
        return rows.filter { row in row.id.map { !$0.isEmpty && ids.insert($0).inserted } ?? false }
    }
}

enum Demo {
    static func decode<T: Decodable>(_ type: T.Type, _ json: String) -> T? {
        try? JSONDecoder().decode(type, from: Data(json.utf8))
    }
}
