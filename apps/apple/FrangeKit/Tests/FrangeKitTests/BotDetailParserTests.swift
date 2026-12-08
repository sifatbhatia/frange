import XCTest
@testable import FrangeKit

final class BotDetailParserTests: XCTestCase {
    private func decodeJSON(_ text: String) throws -> JSONValue {
        try JSONDecoder().decode(JSONValue.self, from: Data(text.utf8))
    }

    func testParsesProfileDescribe() throws {
        let value = try decodeJSON("""
        {
          "name": "artdirector",
          "description": "Visual systems lead",
          "soul": "Sharp eye, zero slop.",
          "model": { "provider": "openrouter", "default": "anthropic/claude-sonnet-4" },
          "toolsets_pinned": true,
          "skills": [
            { "name": "brand-guidelines", "enabled": true },
            { "name": "legacy", "enabled": false }
          ],
          "toolsets": [
            { "name": "browser", "label": "Browser", "description": "Stealth browser", "tool_count": 4, "enabled": true }
          ],
          "mcp_servers": [
            { "name": "penpot", "enabled": true, "transport": "stdio" }
          ]
        }
        """)
        let detail = BotDetailParser.parseProfile(value)
        XCTAssertEqual(detail.name, "artdirector")
        XCTAssertEqual(detail.description, "Visual systems lead")
        XCTAssertEqual(detail.modelProvider, "openrouter")
        XCTAssertEqual(detail.modelDefault, "anthropic/claude-sonnet-4")
        XCTAssertTrue(detail.toolsetsPinned)
        XCTAssertEqual(detail.skills.count, 2)
        XCTAssertEqual(detail.skills[1].stateText, "disabled")
        XCTAssertEqual(detail.toolsets[0].detail, "browser  ·  4 tools  ·  enabled")
        XCTAssertEqual(detail.mcpServers[0].detail, "stdio  ·  enabled")
    }

    func testPresencePriority() throws {
        XCTAssertEqual(BotDetailParser.presenceFromResume(nil), .unknown)
        XCTAssertEqual(
            BotDetailParser.presenceFromResume(try decodeJSON(#"{"running":true,"prompts":[{"id":"p1"}]}"#)),
            .needsAnswer
        )
        XCTAssertEqual(
            BotDetailParser.presenceFromResume(try decodeJSON(#"{"running":false,"pending":[{"status":"queued"}]}"#)),
            .working
        )
        XCTAssertEqual(
            BotDetailParser.presenceFromResume(try decodeJSON(#"{"running":false,"prompts":[],"pending":[]}"#)),
            .idle
        )
    }

    func testSelectPresenceAccessDoesNotCreateUnknownSessions() {
        let refs = [
            BotThreadReference(threadId: "t-old", sessionId: "s-old", profile: "strategist", createdAt: 10),
            BotThreadReference(threadId: "t-new", sessionId: "s-new", profile: "strategist", createdAt: 20),
            BotThreadReference(threadId: "t-can", sessionId: "canon-1", profile: "copywriter", createdAt: 5),
        ]
        XCTAssertEqual(
            BotDetailParser.selectPresenceAccess(profile: "copywriter", canonicalId: "canon-1", threads: refs),
            BotPresenceAccess(kind: .directThread, threadId: "t-can")
        )
        XCTAssertEqual(
            BotDetailParser.selectPresenceAccess(profile: "strategist", canonicalId: nil, threads: refs),
            BotPresenceAccess(kind: .directThread, threadId: "t-new")
        )
        XCTAssertEqual(
            BotDetailParser.selectPresenceAccess(profile: "builder", canonicalId: "canon-builder", threads: refs),
            BotPresenceAccess(kind: .openBotFirst, threadId: "canon-builder")
        )
        XCTAssertEqual(
            BotDetailParser.selectPresenceAccess(profile: "builder", canonicalId: nil, threads: refs),
            .unavailable
        )
    }
}
