import Foundation

public enum RoomsClientError: LocalizedError, Equatable, Sendable {
    case unauthorized
    case invalidResponse
    case badStatus(Int, String?)
    case missing(String)

    public var errorDescription: String? {
        switch self {
        case .unauthorized: return "Your pairing has expired. Enter the bridge token again."
        case .invalidResponse: return "The bridge returned an invalid response."
        case let .badStatus(status, message): return message ?? "The bridge returned HTTP \(status)."
        case let .missing(field): return "The bridge did not return \(field)."
        }
    }
}

/// Pre-commit send refusal. Only this error is safe to put back into the composer.
public struct RoomNotAdmitted: LocalizedError, Equatable, Sendable {
    public let message: String
    public let text: String?
    public let eventId: String?
    public let reason: String?

    public var errorDescription: String? { message }
}

/**
 * Self-contained client for the bridge's allow-listed /api/rooms* surface.
 *
 * The main app's BridgeClient keeps its request plumbing private, but its Pairing is public;
 * this client uses the same credential value directly and keeps the room control surface separate.
 */
public struct RoomsClient: Sendable {
    public let pairing: Pairing
    public let unauthorized: @MainActor @Sendable () -> Void

    public init(pairing: Pairing, unauthorized: @escaping @MainActor @Sendable () -> Void = {}) {
        self.pairing = pairing
        self.unauthorized = unauthorized
    }

    /// host[:port] as the user typed it, for error messages.
    public var host: String {
        guard let name = pairing.baseURL.host(percentEncoded: false) else { return pairing.baseURL.absoluteString }
        if let port = pairing.baseURL.port { return "\(name):\(port)" }
        return name
    }

    private func request(
        _ path: String,
        method: String,
        query: [URLQueryItem] = [],
        body: [String: JSONValue]? = nil,
        timeout: TimeInterval = 65
    ) throws -> URLRequest {
        guard var components = URLComponents(url: pairing.baseURL, resolvingAgainstBaseURL: false) else { throw RoomsClientError.invalidResponse }
        components.path = path
        components.queryItems = query.isEmpty ? nil : query
        guard let url = components.url else { throw RoomsClientError.invalidResponse }
        var request = URLRequest(url: url, timeoutInterval: timeout)
        request.httpMethod = method
        request.setValue("Bearer \(pairing.token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.httpBody = try JSONEncoder().encode(body)
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        }
        return request
    }

    private func validate(_ response: URLResponse, data: Data) async throws {
        guard let http = response as? HTTPURLResponse else { throw RoomsClientError.invalidResponse }
        if http.statusCode == 401 {
            await unauthorized()
            throw RoomsClientError.unauthorized
        }
        guard (200..<300).contains(http.statusCode) else {
            let roomError = try? JSONDecoder().decode(RoomErrorResponse.self, from: data)
            if roomError?.admitted == false {
                throw RoomNotAdmitted(
                    message: roomError?.error ?? "The message was not admitted to the room.",
                    text: roomError?.text,
                    eventId: roomError?.eventId,
                    reason: roomError?.reason
                )
            }
            throw RoomsClientError.badStatus(http.statusCode, roomError?.error)
        }
    }

    private func exchange<Response: Decodable>(_ request: URLRequest) async throws -> Response {
        let (data, response) = try await URLSession.shared.data(for: request)
        try await validate(response, data: data)
        return try JSONDecoder().decode(Response.self, from: data)
    }

    private func get<Response: Decodable>(_ path: String, query: [URLQueryItem] = [], timeout: TimeInterval = 65) async throws -> Response {
        try await exchange(request(path, method: "GET", query: query, timeout: timeout))
    }

    private func post<Response: Decodable>(_ path: String, _ body: [String: JSONValue], timeout: TimeInterval = 65) async throws -> Response {
        try await exchange(request(path, method: "POST", body: body, timeout: timeout))
    }

    public func list(limit: Int = 40, offset: Int = 0, includeDisbanded: Bool = false) async throws -> RoomListResponse {
        var query = [
            URLQueryItem(name: "limit", value: String(limit)),
            URLQueryItem(name: "offset", value: String(offset)),
        ]
        if includeDisbanded { query.append(URLQueryItem(name: "includeDisbanded", value: "1")) }
        return try await get("/api/rooms", query: query)
    }

    private static func memberValues(_ members: [RoomMemberSpec]) -> [JSONValue] {
        members.map { member in
            if member.displayName?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty != false {
                return .string(member.profile)
            }
            return .object([
                "profile": .string(member.profile),
                "displayName": .string(member.displayName ?? ""),
            ])
        }
    }

    public func create(name: String, members: [RoomMemberSpec]) async throws -> RoomCreateResponse {
        return try await post("/api/rooms", [
            "name": .string(name),
            "members": .array(Self.memberValues(members)),
        ], timeout: 90)
    }

    public func open(
        roomId: String,
        sinceSeq: Int64? = nil,
        beforeSeq: Int64? = nil,
        limit: Int? = nil,
        statusOnly: Bool = false
    ) async throws -> RoomOpenResponse {
        var body: [String: JSONValue] = ["roomId": .string(roomId)]
        if let sinceSeq { body["sinceSeq"] = .number(Double(sinceSeq)) }
        if let beforeSeq { body["beforeSeq"] = .number(Double(beforeSeq)) }
        if let limit { body["limit"] = .number(Double(limit)) }
        if statusOnly { body["statusOnly"] = .bool(true) }
        return try await post("/api/rooms/open", body, timeout: 90)
    }

    public func send(
        roomId: String,
        text: String,
        eventId: String = UUID().uuidString,
        attachments: [[String: JSONValue]] = []
    ) async throws -> RoomSendResponse {
        var body: [String: JSONValue] = [
            "roomId": .string(roomId),
            "eventId": .string(eventId),
            "text": .string(text),
        ]
        if !attachments.isEmpty {
            body["attachments"] = .array(attachments.map { .object($0) })
        }
        return try await post("/api/rooms/send", body, timeout: 90)
    }

    public func updateContext(
        roomId: String,
        purpose: String,
        notes: String,
        routing: String,
        leadMemberId: String? = nil
    ) async throws {
        var body: [String: JSONValue] = [
            "roomId": .string(roomId),
            "purpose": .string(purpose),
            "notes": .string(notes),
            "routing": .string(routing),
        ]
        if let leadMemberId, !leadMemberId.isEmpty {
            body["leadMemberId"] = .string(leadMemberId)
        }
        let _: JSONValue = try await post("/api/rooms/context", body, timeout: 65)
    }

    private func control(roomId: String, fields: [String: JSONValue], timeout: TimeInterval = 90) async throws -> RoomControlResponse {
        var body = fields
        body["roomId"] = .string(roomId)
        return try await post("/api/rooms/control", body, timeout: timeout)
    }

    public func stop(roomId: String, cancelId: String? = nil) async throws -> RoomControlResponse {
        var fields: [String: JSONValue] = ["action": .string("stop")]
        if let cancelId { fields["cancelId"] = .string(cancelId) }
        return try await control(roomId: roomId, fields: fields)
    }

    public func continueDiscussion(roomId: String, discussionEventId: String) async throws -> RoomControlResponse {
        return try await control(roomId: roomId, fields: [
            "action": .string("continue"),
            "discussionEventId": .string(discussionEventId),
        ])
    }

    public func retry(roomId: String, taskId: String, memberId: String? = nil, executionGeneration: Int? = nil) async throws -> RoomControlResponse {
        var fields: [String: JSONValue] = [
            "action": .string("retry"),
            "taskId": .string(taskId),
        ]
        if let memberId { fields["memberId"] = .string(memberId) }
        if let executionGeneration { fields["executionGeneration"] = .number(Double(executionGeneration)) }
        return try await control(roomId: roomId, fields: fields)
    }

    public func approve(
        roomId: String,
        memberId: String,
        taskId: String,
        requestId: String,
        executionGeneration: Int,
        choice: String
    ) async throws -> RoomControlResponse {
        return try await control(roomId: roomId, fields: [
            "action": .string("approve"),
            "memberId": .string(memberId),
            "taskId": .string(taskId),
            "requestId": .string(requestId),
            "executionGeneration": .number(Double(executionGeneration)),
            "choice": .string(choice),
        ])
    }

    public func members(roomId: String, members: [RoomMemberSpec], eventId: String = UUID().uuidString) async throws -> RoomMembersResponse {
        return try await post("/api/rooms/members", [
            "roomId": .string(roomId),
            "eventId": .string(eventId),
            "members": .array(Self.memberValues(members)),
        ], timeout: 90)
    }

    public func rename(roomId: String, name: String, eventId: String = UUID().uuidString) async throws -> RoomRenameResponse {
        return try await post("/api/rooms/rename", [
            "roomId": .string(roomId),
            "eventId": .string(eventId),
            "name": .string(name),
        ])
    }

    public func context(
        roomId: String,
        purpose: String = "",
        notes: String = "",
        routing: String? = nil,
        leadMemberId: String? = nil,
        eventId: String = UUID().uuidString
    ) async throws -> RoomContextResponse {
        var body: [String: JSONValue] = [
            "roomId": .string(roomId),
            "eventId": .string(eventId),
            "purpose": .string(purpose),
            "notes": .string(notes),
        ]
        if let routing { body["routing"] = .string(routing) }
        if let leadMemberId { body["leadMemberId"] = .string(leadMemberId) }
        return try await post("/api/rooms/context", body, timeout: 90)
    }

    public func disband(roomId: String, cancelId: String? = nil) async throws -> RoomDisbandResponse {
        var body: [String: JSONValue] = ["roomId": .string(roomId)]
        if let cancelId { body["cancelId"] = .string(cancelId) }
        return try await post("/api/rooms/disband", body, timeout: 130)
    }

    /**
     * Consume /api/rooms/events until the task is cancelled or the stream ends.
     * Malformed payloads are ignored; heartbeats never reach the SSEParser as data frames.
     */
    public func events(onEvent: @escaping @MainActor @Sendable (RoomChangeEvent) async -> Void) async throws {
        var request = try request("/api/rooms/events", method: "GET", timeout: 65)
        request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
        let (bytes, response) = try await URLSession.shared.bytes(for: request)
        if let http = response as? HTTPURLResponse, http.statusCode != 401, !(200..<300).contains(http.statusCode) {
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
            try Task.checkCancellation()
            if let data = parser.feed(byte: byte), let event = try? decoder.decode(RoomChangeEvent.self, from: data) {
                await onEvent(event)
            }
        }
    }
}
