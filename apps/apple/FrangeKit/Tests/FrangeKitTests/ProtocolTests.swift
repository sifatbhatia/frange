import Foundation
import XCTest
@testable import FrangeKit

final class ProtocolTests: XCTestCase {
    func testNamedResyncDoesNotLeakIntoNextFrame() {
        var parser = SSEParser()
        XCTAssertEqual(parser.feed(bytes: "event: resync\ndata: {}\n\n".utf8).count, 1)
        XCTAssertEqual(parser.lastEventName, "resync")
        XCTAssertEqual(parser.feed(bytes: "data: {}\n\n".utf8).count, 1)
        XCTAssertNil(parser.lastEventName)
    }

    func testReceiptAndPreviewLifetime() async throws {
        let decoder = JSONDecoder()
        let event = try decoder.decode(RunEvent.self, from: Data(#"{"type":"RUN_STARTED","admissionId":"a"}"#.utf8))
        XCTAssertEqual(event, .runStarted("a"))
        let body: [String: Any] = ["threadId": "t", "admissionId": "a", "messages": (0...60).map { ["id": String($0)] }]
        let response = try decoder.decode(OpenThreadResponse.self, from: JSONSerialization.data(withJSONObject: body))
        XCTAssertEqual(response.admissionId, "a")
        let cache = RecentHistory()
        let now = ContinuousClock.now
        await cache.remember(response, session: "s", now: now)
        let preview = await cache.preview("s", now: now)
        XCTAssertEqual(preview?.count, 60)
        XCTAssertEqual(preview?.first?.id, "1")
        let isolated = await RecentHistory().preview("s")
        XCTAssertNil(isolated)
        let expired = await cache.preview("s", now: now.advanced(by: .seconds(1800)))
        XCTAssertNil(expired)
        await cache.remember(response, session: "s")
        await cache.remove("t")
        let invalidated = await cache.preview("s")
        XCTAssertNil(invalidated)
    }

    func testPartialAndUnknownBridgeResponseFields() throws {
        let decoder = JSONDecoder()
        let page = try decoder.decode(SessionsResponse.self, from: Data(#"{"next_cursor":"more","unknown":true,"sessions":[{"id":"one","last_active_at":42.5},{}]}"#.utf8))
        XCTAssertEqual(page.nextCursor, "more")
        XCTAssertEqual(page.sessions?.first?.lastActiveAt, 42.5)
        XCTAssertNil(page.sessions?.last?.title)

        let open = try decoder.decode(OpenThreadResponse.self, from: Data(#"{"messages":[{},{"content":[{"future":true}]}],"info":{"model":"test"},"agent":{"name":"Agent"}}"#.utf8))
        XCTAssertEqual(open.messages?.count, 2)
        XCTAssertEqual(open.messages?.last?.content, .array([.object(["future": .bool(true)])]))
        XCTAssertEqual(open.info?["model"]?.string, "test")
        XCTAssertNil(open.agent?.id)
        XCTAssertNil(open.running)

        let model = try decoder.decode(RPCResponse<ModelOptionsResponse>.self, from: Data(#"{"result":{"providers":[{"slug":"test","is_current":true}]}}"#.utf8))
        XCTAssertEqual(model.result?.providers?.first?.isCurrent, true)
        let error = try decoder.decode(BridgeErrorResponse.self, from: Data(#"{"error":"unauthorized"}"#.utf8))
        XCTAssertEqual(error.error, "unauthorized")
        let prompt = try decoder.decode(PromptResponse.self, from: Data(#"{"status":"already_resolved","prompt_id":"p1"}"#.utf8))
        XCTAssertEqual(prompt.promptId, "p1")
    }

    func testModelProviderDecodesOptionalNames() throws {
        let decoder = JSONDecoder()
        let response = try decoder.decode(ModelOptionsResponse.self, from: Data(#"{"model":"grok-4.7","provider":"cursor","providers":[{"slug":"cursor","name":"Cursor","is_current":true,"models":["a","grok-4.7[ctx]"],"names":{"a":"Auto","grok-4.7[ctx]":"grok 4.7"}}]}"#.utf8))
        let provider = response.providers?.first
        XCTAssertEqual(provider?.names?["a"], "Auto")
        XCTAssertEqual(provider?.names?["grok-4.7[ctx]"], "grok 4.7")
        let plain = try decoder.decode(ModelOptionsResponse.self, from: Data(#"{"providers":[{"slug":"test"}]}"#.utf8))
        XCTAssertNil(plain.providers?.first?.names)
    }

    func testEveryResponseAllowsMissingFields() throws {
        let decoder = JSONDecoder()
        let empty = Data("{}".utf8)
        let types: [any Decodable.Type] = [
            BridgeErrorResponse.self, HealthResponse.self, SessionsResponse.self, OpenThreadResponse.self,
            SteerResponse.self, OKResponse.self, PromptResponse.self, ModelOptionsResponse.self, ModelChangeResponse.self,
            UploadResponse.self, BotsResponse.self, RPCResponse<JSONValue>.self, AgentsResponse.self,
            AgentThreadsResponse.self, AgentThread.self, ThreadsResponse.self
        ]
        for type in types { _ = try decoder.decode(type, from: empty) }
    }

    func testSSEFramesSpanByteChunksAndUseOnlyDataFields() throws {
        var parser = SSEParser()
        XCTAssertTrue(parser.feed(bytes: ": keepalive\r\n\r\nid: 1\r\ndata: {\"type\":\r\ndata: \"RUN_STARTED\"}\r\n".utf8).isEmpty)
        XCTAssertTrue(parser.feed(bytes: "".utf8).isEmpty)
        let frames = parser.feed(bytes: "\r\ndata:{\"type\":\"RUN_ERROR\",\"message\":\"Échec\"}\n\n".utf8)
        XCTAssertEqual(try frames.map { try JSONDecoder().decode(RunEvent.self, from: $0) }, [.runStarted(nil), .runError("Échec")])
    }

    func testSSELinesIgnoreEmptyAndDoNotHideMalformedJSON() throws {
        var parser = SSEParser()
        XCTAssertNil(parser.feed(line: ""))
        XCTAssertNil(parser.feed(line: "event: message"))
        XCTAssertNil(parser.feed(line: "data: not json\r"))
        let frame = try XCTUnwrap(parser.feed(line: "\r"))
        XCTAssertThrowsError(try JSONDecoder().decode(RunEvent.self, from: frame))
    }

    func testRunEventDefaultsAndUnknownCases() throws {
        func event(_ json: String) throws -> RunEvent { try JSONDecoder().decode(RunEvent.self, from: Data(json.utf8)) }
        XCTAssertEqual(try event(#"{"type":"FUTURE"}"#), .unknown)
        XCTAssertEqual(try event(#"{"type":"STEP_FINISHED"}"#), .unknown)
        XCTAssertEqual(try event(#"{"type":"TOOL_CALL_ARGS"}"#), .unknown)
        XCTAssertEqual(try event(#"{}"#), .unknown)
        XCTAssertEqual(try event(#"{"type":"RUN_ERROR"}"#), .runError("The run failed."))
        XCTAssertEqual(try event(#"{"type":"TEXT_MESSAGE_CONTENT","messageId":"m0","delta":"hi"}"#), .textDelta(id: "m0", delta: "hi"))
    }
}
