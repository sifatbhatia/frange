import Foundation
import FrangeKit

enum BridgeFailure: LocalizedError {
    case unauthorized, invalidResponse, badStatus(Int, String?), missing(String), largeFile, emptyFile, failed(String)

    var errorDescription: String? {
        switch self {
        case .unauthorized: return "Your pairing has expired. Enter the bridge token again."
        case .invalidResponse: return "The bridge returned an invalid response."
        case let .badStatus(status, message): return message ?? "The bridge returned HTTP \(status)."
        case let .missing(field): return "The bridge did not return \(field)."
        case .largeFile: return "Interfrange can send files up to 25 MB."
        case .emptyFile: return "This file is empty."
        case let .failed(message): return message
        }
    }

    static func friendly(_ error: any Error, host: String? = nil) -> String {
        if let error = error as? URLError {
            let at = host.flatMap { $0.isEmpty ? nil : $0 } ?? "the bridge"
            switch error.code {
            case .cannotFindHost, .dnsLookupFailed:
                return "Couldn’t find \(at). If it’s a Tailscale name, check Tailscale is on, or use the PC’s 100.x address."
            case .cannotConnectToHost:
                return "Couldn’t connect to \(at). Check that the Interfrange gateway is running on the PC and reachable from this device."
            case .notConnectedToInternet, .networkConnectionLost, .timedOut:
                return "Couldn’t reach the bridge. Check that it’s running and that this device is on the same network or connected to Tailscale."
            default: break
            }
        }
        return error.localizedDescription
    }
}

struct HostFilePosition: Identifiable, Sendable {
    var id: UUID = UUID()
    let path: String
    var line: Int? = nil
    var endLine: Int? = nil
    var column: Int? = nil

    var url: URL? {
        var components = URLComponents()
        components.scheme = "frange-file"
        components.host = "preview"
        var items = [URLQueryItem(name: "path", value: path)]
        if let line { items.append(.init(name: "line", value: String(line))) }
        if let endLine { items.append(.init(name: "endLine", value: String(endLine))) }
        if let column { items.append(.init(name: "column", value: String(column))) }
        components.queryItems = items
        return components.url
    }

    static func from(_ url: URL) -> Self? {
        guard url.scheme == "frange-file", url.host == "preview",
              let query = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems else { return nil }
        func value(_ name: String) -> String? { query.first { $0.name == name }?.value }
        guard let path = value("path"), !path.isEmpty else { return nil }
        return .init(path: path, line: value("line").flatMap { Int($0) },
                     endLine: value("endLine").flatMap { Int($0) }, column: value("column").flatMap { Int($0) })
    }
}

struct HostFilePreview: Decodable, Sendable {
    let name: String
    let displayPath: String
    let content: String?
    let truncated: Bool?
    let fileRef: String?
    let mimeType: String?
    let size: Int?
}

struct BridgeClient: Sendable {
    let pairing: Pairing
    let recentHistory = RecentHistory()

    func terminalURL(threadID: String) -> URL? {
        guard var url = URLComponents(url: pairing.baseURL, resolvingAgainstBaseURL: false) else { return nil }
        var fragment = URLComponents()
        fragment.queryItems = [URLQueryItem(name: "threadId", value: threadID), URLQueryItem(name: "token", value: pairing.token)]
        url.path = "/terminal"
        url.percentEncodedFragment = fragment.percentEncodedQuery
        return url.url
    }

    func browserLiveFrame(path: String, ifNoneMatch: String? = nil) async -> (Data?, String?) {
        let normalized = path.hasPrefix("/") ? path : "/\(path)"
        guard let url = URL(string: normalized, relativeTo: pairing.baseURL)?.absoluteURL else { return (nil, ifNoneMatch) }
        var req = URLRequest(url: url, timeoutInterval: 20)
        req.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization")
        req.setValue("image/webp,image/jpeg,image/png,*/*", forHTTPHeaderField: "Accept")
        if let ifNoneMatch, !ifNoneMatch.isEmpty {
            req.setValue(ifNoneMatch, forHTTPHeaderField: "If-None-Match")
        }
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse else { return (nil, ifNoneMatch) }
        let nextTag = http.value(forHTTPHeaderField: "ETag") ?? ifNoneMatch
        if http.statusCode == 304 || http.statusCode == 204 { return (nil, nextTag) }
        guard (200 ..< 300).contains(http.statusCode), !data.isEmpty else { return (nil, nextTag) }
        return (data, nextTag)
    }

    func browserLiveStatus(path: String) async -> [String: JSONValue]? {
        let normalized = path.hasPrefix("/") ? path : "/\(path)"
        guard let url = URL(string: normalized, relativeTo: pairing.baseURL)?.absoluteURL else { return nil }
        var req = URLRequest(url: url, timeoutInterval: 15)
        req.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization")
        guard let (data, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse,
              (200 ..< 300).contains(http.statusCode),
              let parsed = try? JSONDecoder().decode([String: JSONValue].self, from: data) else { return nil }
        return parsed
    }

    func browserLiveInput(path: String, payload: [String: JSONValue]) async -> Bool {
        let normalized = path.hasPrefix("/") ? path : "/\(path)"
        guard let url = URL(string: normalized, relativeTo: pairing.baseURL)?.absoluteURL,
              let body = try? JSONEncoder().encode(payload) else { return false }
        var req = URLRequest(url: url, timeoutInterval: 25)
        req.httpMethod = "POST"
        req.httpBody = body
        req.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization")
        req.setValue("application/json", forHTTPHeaderField: "Content-Type")
        guard let (_, resp) = try? await URLSession.shared.data(for: req),
              let http = resp as? HTTPURLResponse else { return false }
        return (200 ..< 300).contains(http.statusCode)
    }
    var unauthorized: @MainActor @Sendable () -> Void = {}

    /// host[:port] as the user typed it, for error messages.
    var host: String {
        guard let name = pairing.baseURL.host(percentEncoded: false) else { return pairing.baseURL.absoluteString }
        if let port = pairing.baseURL.port { return "\(name):\(port)" }
        return name
    }

    private struct NoBody: Encodable {}

    private func request<Body: Encodable>(
        _ path: String, method: String, query: [URLQueryItem] = [], body: Body?, timeout: TimeInterval = 65
    ) throws -> URLRequest {
        guard var components = URLComponents(url: pairing.baseURL, resolvingAgainstBaseURL: false) else { throw BridgeFailure.invalidResponse }
        components.path = path
        components.queryItems = query.isEmpty ? nil : query
        guard let url = components.url else { throw BridgeFailure.invalidResponse }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = method
        if path != "/health" { request.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization") }
        if let body {
            request.httpBody = try JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    private func validate(_ response: URLResponse, data: Data) async throws {
        guard let http = response as? HTTPURLResponse else { throw BridgeFailure.invalidResponse }
        if http.statusCode == 401 {
            await unauthorized()
            throw BridgeFailure.unauthorized
        }
        guard (200..<300).contains(http.statusCode) else {
            let message = try? JSONDecoder().decode(BridgeErrorResponse.self, from: data).error
            throw BridgeFailure.badStatus(http.statusCode, message)
        }
    }

    private func exchange<Response: Decodable>(_ request: URLRequest) async throws -> Response {
        let (data, response) = try await URLSession.shared.data(for: request)
        try await validate(response, data: data)
        return try JSONDecoder().decode(Response.self, from: data)
    }

    private func get<Response: Decodable>(_ path: String, query: [URLQueryItem] = [], timeout: TimeInterval = 65) async throws -> Response {
        try await exchange(request(path, method: "GET", query: query, body: nil as NoBody?, timeout: timeout))
    }

    private func post<Response: Decodable>(_ path: String, _ body: [String: JSONValue], timeout: TimeInterval = 65) async throws -> Response {
        try await exchange(request(path, method: "POST", body: body, timeout: timeout))
    }

    func health() async throws -> HealthResponse { try await get("/health", timeout: 12) }
    func sessions(query: String, cursor: String? = nil) async throws -> SessionsResponse {
        var items = [URLQueryItem(name: "limit", value: "50")]
        if !query.isEmpty { items.append(.init(name: "query", value: query)) }
        if let cursor { items.append(.init(name: "cursor", value: cursor)) }
        return try await get("/api/sessions", query: items)
    }

    /// History with tool outputs left out (fetched on demand); statusOnly answers running state and info only.
    func open(sessionId: String, statusOnly: Bool = false, admissionID: String? = nil, historyCursor: String? = nil) async throws -> OpenThreadResponse {
        var body: [String: JSONValue] = ["sessionId": .string(sessionId), "lazyTools": .bool(true), "statusOnly": .bool(statusOnly)]
        if !statusOnly { body["historyLimit"] = .number(60) }
        if let historyCursor { body["historyCursor"] = .string(historyCursor) }
        if let admissionID { body["admissionId"] = .string(admissionID) }
        let result: OpenThreadResponse = try await post("/api/threads/open", body)
        if statusOnly && result.offlineFallback == true { throw URLError(.networkConnectionLost) }
        if let admissionID {
            guard result.admissionId == admissionID, result.running != nil else { throw BridgeFailure.invalidResponse }
        }
        if !statusOnly && historyCursor == nil && !Task.isCancelled { await recentHistory.remember(result, session: sessionId) }
        return result
    }

    /// One tool output a history marked contentPending; nil when the bridge no longer has it.
    func readFile(_ file: HostFilePosition, threadID: String) async throws -> HostFilePreview {
        var body: [String: JSONValue] = ["path": .string(file.path), "threadId": .string(threadID)]
        if let line = file.line { body["line"] = .number(Double(line)) }
        if let endLine = file.endLine { body["endLine"] = .number(Double(endLine)) }
        if let column = file.column { body["column"] = .number(Double(column)) }
        return try await post("/api/files/read", body, timeout: 20)
    }

    func toolResult(sessionId: String, toolCallId: String) async -> String? {
        let response: ToolResultResponse? = try? await get("/api/threads/tool-result", query: [
            .init(name: "sessionId", value: sessionId), .init(name: "toolCallId", value: toolCallId),
        ])
        return response?.content
    }

    /// Delete a conversation for good — a hermes session or a coding-agent thread.
    func deleteSession(_ sessionId: String) async throws {
        let _: OKResponse = try await post("/api/sessions/delete", ["sessionId": .string(sessionId)])
        await recentHistory.remove(sessionId)
    }

    struct RenameSnapshot: Decodable {
        let sessionId: String
        let title: String?
        let revision: Int
        let generation: Int?
    }
    struct RenameResult: Decodable { let title: String }

    func renameSnapshot(_ sessionId: String) async throws -> RenameSnapshot {
        try await get("/api/threads/rename", query: [.init(name: "sessionId", value: sessionId)])
    }

    func renameSession(_ snapshot: RenameSnapshot, title: String) async throws -> String {
        var body: [String: JSONValue] = ["sessionId": .string(snapshot.sessionId), "title": .string(title), "revision": .number(Double(snapshot.revision))]
        if let generation = snapshot.generation { body["generation"] = .number(Double(generation)) }
        let result: RenameResult = try await post("/api/threads/rename", body)
        return result.title
    }

    func bots() async throws -> BotsResponse { try await get("/api/bots") }

    func openBot(profile: String, statusOnly: Bool = false) async throws -> OpenThreadResponse {
        try await post("/api/bots/open", ["profile": .string(profile), "lazyTools": .bool(true), "statusOnly": .bool(statusOnly)])
    }

    func agents() async throws -> AgentsResponse { try await get("/api/agents") }
    func agentThreads() async throws -> AgentThreadsResponse { try await get("/api/agents/threads") }
    func startAgent(id: String, project: String?) async throws -> AgentThread {
        var body: [String: JSONValue] = ["agentId": .string(id)]
        if let project { body["project"] = .string(project) }
        return try await post("/api/agents/threads", body)
    }

    func steer(threadId: String, text: String) async throws -> SteerResponse {
        try await post("/api/threads/steer", ["threadId": .string(threadId), "text": .string(text)])
    }

    func interrupt(threadId: String) async throws {
        let _: OKResponse = try await post("/api/threads/interrupt", ["threadId": .string(threadId)], timeout: 10)
    }

    func respond(threadId: String, prompt: Prompt, value: String) async throws {
        var body: [String: JSONValue] = [
            "threadId": .string(threadId), "kind": .string(prompt.kind.rawValue),
            "promptId": .string(prompt.promptId), "value": .string(value)
        ]
        if let generation = prompt.generation { body["generation"] = .number(Double(generation)) }
        let _: PromptResponse = try await post("/api/prompts/respond", body)
    }

    func models(threadId: String, refresh: Bool) async throws -> ModelOptionsResponse {
        var query = [URLQueryItem(name: "threadId", value: threadId)]
        if refresh { query.append(.init(name: "refresh", value: "1")) }
        return try await get("/api/threads/model", query: query, timeout: refresh ? 190 : 65)
    }

    func setModel(threadId: String, model: String, provider: String?, reasoning: String?, confirm: String?) async throws -> ModelChangeResponse {
        var body: [String: JSONValue] = ["threadId": .string(threadId), "model": .string(model)]
        if let provider { body["provider"] = .string(provider) }
        if let reasoning { body["reasoning"] = .string(reasoning) }
        if let confirm { body["confirm"] = .string(confirm) }
        return try await post("/api/threads/model", body)
    }

    func fusionStatus() async throws -> FusionStatus {
        try await get("/api/fusion/status")
    }

    func enableFusion(threadId: String, lead: FusionModel, sidekick: FusionModel) async throws {
        let _: JSONValue = try await post("/api/threads/fusion", [
            "threadId": .string(threadId), "enabled": .bool(true),
            "lead": .object(["model": .string(lead.model), "provider": .string(lead.provider)]),
            "sidekick": .object(["model": .string(sidekick.model), "provider": .string(sidekick.provider)])
        ])
    }

    func upload(name: String, mimeType: String, data: Data) async throws -> String {
        let result: UploadResponse = try await post("/api/uploads", [
            "name": .string(name), "mimeType": .string(mimeType), "base64": .string(data.base64EncodedString())
        ], timeout: 300)
        guard let id = result.id, !id.isEmpty else { throw BridgeFailure.missing("an upload ID") }
        return id
    }

    func rpc<Result: Codable & Equatable & Sendable>(
        _ method: String, params: [String: JSONValue], threadId: String? = nil, timeoutMs: Int? = nil
    ) async throws -> Result? {
        var body: [String: JSONValue] = ["method": .string(method), "params": .object(params)]
        if let threadId { body["threadId"] = .string(threadId) }
        if let timeoutMs { body["timeoutMs"] = .number(Double(timeoutMs)) }
        let response: RPCResponse<Result> = try await post("/api/rpc", body, timeout: timeoutMs.map { Double($0) / 1_000 + 10 } ?? 65)
        return response.result
    }


    // ── Providers & models management ────────────────────────────────────────

    /// Inventory for the providers screen. First refresh can probe every
    /// provider live on the gateway — slow once, cached after.
    func providers(refresh: Bool = false) async throws -> ProviderInventory {
        var query: [URLQueryItem] = []
        if refresh { query.append(.init(name: "refresh", value: "1")) }
        return try await get("/api/providers", query: query, timeout: refresh ? 200 : 65)
    }

    func saveProviderKey(slug: String, apiKey: String) async throws -> ProviderInventoryRow? {
        let response: ProviderRowResponse = try await post("/api/providers/save-key", ["slug": .string(slug), "apiKey": .string(apiKey)], timeout: 120)
        return response.provider
    }

    func disconnectProvider(slug: String) async throws {
        let _: JSONValue = try await post("/api/providers/disconnect", ["slug": .string(slug)])
    }

    func setDefaultModel(model: String, provider: String) async throws {
        let _: JSONValue = try await post("/api/providers/default", ["model": .string(model), "provider": .string(provider)])
    }

    func botConfig(profile: String) async throws -> JSONValue {
        try await get("/api/bots/config", query: [.init(name: "profile", value: profile)])
    }

    func saveBotConfig(_ body: [String: JSONValue]) async throws -> JSONValue {
        try await post("/api/bots/config", body)
    }

    func createBot(_ body: [String: JSONValue]) async throws -> JSONValue {
        try await post("/api/bots/create", body)
    }

    func mcpServers(profile: String? = nil) async throws -> JSONValue {
        var query: [URLQueryItem] = []
        if let profile, !profile.isEmpty { query.append(.init(name: "profile", value: profile)) }
        return try await get("/api/mcp/servers", query: query)
    }

    func toggleMcpServer(name: String, enabled: Bool, profile: String? = nil) async throws -> JSONValue {
        var body: [String: JSONValue] = ["name": .string(name), "enabled": .bool(enabled)]
        if let profile, !profile.isEmpty { body["profile"] = .string(profile) }
        return try await post("/api/mcp/toggle", body)
    }

    func testMcpServer(name: String, profile: String? = nil) async throws -> JSONValue {
        var body: [String: JSONValue] = ["name": .string(name)]
        if let profile, !profile.isEmpty { body["profile"] = .string(profile) }
        return try await post("/api/mcp/test", body, timeout: 55)
    }

    func systemMachines() async throws -> JSONValue {
        try await get("/api/system/machines")
    }

    func customEndpoints() async throws -> [CustomEndpoint] {
        let response: CustomEndpointsResponse = try await get("/api/providers/custom")
        return response.providers ?? []
    }

    func saveCustomEndpoint(_ endpoint: CustomEndpoint, originalName: String? = nil, apiKey: String? = nil) async throws -> [CustomEndpoint] {
        var body: [String: JSONValue] = [:]
        if !endpoint.name.isEmpty { body["name"] = .string(endpoint.name) }
        if let baseUrl = endpoint.baseUrl { body["base_url"] = .string(baseUrl) }
        if let keyEnv = endpoint.keyEnv { body["key_env"] = .string(keyEnv) }
        if let model = endpoint.model { body["model"] = .string(model) }
        if let originalName, !originalName.isEmpty { body["originalName"] = .string(originalName) }
        if let apiKey, !apiKey.isEmpty { body["api_key"] = .string(apiKey) }
        let response: CustomEndpointsResponse = try await post("/api/providers/custom", body)
        return response.providers ?? []
    }

    func removeCustomEndpoint(name: String) async throws -> [CustomEndpoint] {
        let response: CustomEndpointsResponse = try await post("/api/providers/custom", ["remove": .bool(true), "name": .string(name)])
        return response.providers ?? []
    }

    func fallbackChain() async throws -> [FallbackEntry] {
        let response: FallbackResponse = try await get("/api/providers/fallback")
        return response.providers ?? []
    }

    func writeFallbackChain(_ entries: [FallbackEntry]) async throws -> [FallbackEntry] {
        let rows: [JSONValue] = entries.map { entry in
            var row: [String: JSONValue] = ["provider": .string(entry.provider), "model": .string(entry.model)]
            if let keyEnv = entry.keyEnv { row["key_env"] = .string(keyEnv) }
            return .object(row)
        }
        let response: FallbackResponse = try await post("/api/providers/fallback", ["providers": .array(rows)])
        return response.providers ?? []
    }

    /// Refresh a chat's runtime after MCP/prompt changes; costs one cache-breaking turn.
    /// The gateway may answer consentRequired — re-run with confirm: true once the user agrees.
    func refreshRuntime(threadId: String, mode: String, confirm: Bool = false) async throws -> JSONValue? {
        try await post("/api/threads/\(threadId)/refresh-runtime", ["mode": .string(mode), "confirm": .bool(confirm)], timeout: 120)
    }

    func threads() async throws -> ThreadsResponse { try await get("/api/threads") }

    func deleteThread(_ id: String) async throws {
        let _: OKResponse = try await exchange(request("/api/threads", method: "DELETE", body: ["threadId": JSONValue.string(id)]))
    }

    func automationList(includeArchived: Bool = false) async throws -> AutomationSnapshot {
        let query = includeArchived ? [URLQueryItem(name: "includeArchived", value: "1")] : []
        let val: JSONValue = try await get("/api/automation", query: query)
        return AutomationParser.parseSnapshot(val)
    }

    func automationKanbanTaskDetail(boardSlug: String, taskId: String) async throws -> KanbanTaskDetail? {
        let b = boardSlug.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? boardSlug
        let t = taskId.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? taskId
        let val: JSONValue = try await get("/api/automation/kanban/tasks/\(b)/\(t)")
        return AutomationParser.parseKanbanTaskDetail(val)
    }

    func automationCron(_ params: [String: JSONValue]) async throws {
        let _: JSONValue = try await post("/api/automation/cron", params)
    }

    func run(threadId: String, runID: String, content: JSONValue, onEvent: @MainActor @Sendable (RunEvent) -> Void) async throws {
        await recentHistory.remove(threadId)
        let input: [String: JSONValue] = [
            "threadId": .string(threadId), "runId": .string(runID),
            "state": .object([:]), "tools": .array([]), "context": .array([]), "forwardedProps": .object([:]),
            "messages": .array([.object(["id": .string("user-" + UUID().uuidString), "role": .string("user"), "content": content])])
        ]
        var request = try request("/copilotkit/agent/hermes/run", method: "POST", body: input, timeout: 300)
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        if let response = response as? HTTPURLResponse, response.statusCode != 401, !(200..<300).contains(response.statusCode) {
            var data = Data()
            for try await byte in bytes {
                data.append(byte)
                if data.count == 64 * 1024 { break }
            }
            try await validate(response, data: data)
        } else {
            try await validate(response, data: Data())
        }
        let decoder = JSONDecoder()
        var parser = SSEParser()
        for try await byte in bytes {
            if let data = parser.feed(byte: byte), let event = try? decoder.decode(RunEvent.self, from: data) {
                try Task.checkCancellation()
                await onEvent(event)
                switch event {
                case .runFinished, .runError: return
                default: break
                }
            }
        }
        throw URLError(.networkConnectionLost)
    }

    private struct PushChangeEvent: Decodable {
        let kind: String?
    }

    /// Subscribe to multiplexed push change events (`/api/frange/events`) to replace 15s polling.
    func streamFrangeEvents(onKind: @MainActor @Sendable (String) -> Void) async throws {
        var req = try request("/api/frange/events", method: "GET", body: nil as NoBody?, timeout: 300)
        req.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        let (bytes, response) = try await URLSession.shared.bytes(for: req)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else { return }
        let decoder = JSONDecoder()
        var parser = SSEParser()
        for try await byte in bytes {
            guard let data = parser.feed(byte: byte) else { continue }
            try Task.checkCancellation()
            if parser.lastEventName == "ready" || parser.lastEventName == "resync" {
                await onKind("resync")
            } else if let ev = try? decoder.decode(PushChangeEvent.self, from: data),
                      let kind = ev.kind, !kind.isEmpty {
                await onKind(kind)
            }
        }
    }
}
