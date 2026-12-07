import Foundation
import XCTest
@testable import FrangeKit

/**
 * Room wire-model tests. The list and open fixtures are byte-for-byte responses captured
 * read-only from the live bridge's pre-existing "thorns & theory" room. Like the other
 * FrangeKit fixtures they are read beside this test file, so no resource copy step is needed.
 */
final class RoomModelTests: XCTestCase {
    private func resource(_ name: String) throws -> String {
        let url = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()
            .appendingPathComponent("Resources", isDirectory: true)
            .appendingPathComponent(name)
        return try String(contentsOf: url, encoding: .utf8)
    }

    private func decode<Response: Decodable>(_ type: Response.Type, from json: String) throws -> Response {
        try JSONDecoder().decode(type, from: Data(json.utf8))
    }

    func testLiveRoomsListDecodesRosterStateAndCapabilities() throws {
        let response = try decode(RoomListResponse.self, from: resource("rooms-list-live.json"))

        XCTAssertEqual(response.available, true)
        XCTAssertEqual(response.driver, true)
        XCTAssertTrue(response.seatableProfiles?.contains("coach") == true)
        XCTAssertTrue(response.methods?.contains("groups.approve") == true)
        XCTAssertEqual(response.maxLogLimit, 500)
        XCTAssertNil(response.nextOffset)

        let room = try XCTUnwrap(response.rooms?.first)
        XCTAssertEqual(response.rooms?.count, 1)
        XCTAssertEqual(room.name, "thorns & theory")
        XCTAssertEqual(room.stableId, "815e2e03-8b39-4836-8795-76db369953bf")
        XCTAssertEqual(room.members?.count, 6)
        XCTAssertEqual(room.state, "idle")
        XCTAssertEqual(room.latestSeq, 9)
        XCTAssertEqual(room.driver?.working, false)
        XCTAssertEqual(room.driver?.blocked, false)
        XCTAssertEqual(room.driver?.counts?["cancelled"], 1)
        XCTAssertEqual(room.driver?.counts?["settled"], 3)

        let first = try XCTUnwrap(room.members?.first)
        XCTAssertEqual(first.memberId, "lumiere2")
        XCTAssertEqual(first.handle, "lumiere2")
        XCTAssertEqual(first.displayName, "Lumière · Thorns & Theory")
        XCTAssertEqual(first.colorIndex, 3)
        XCTAssertEqual(first.target?["kind"]?.string, "local")
        XCTAssertTrue(room.members?.allSatisfy { ($0.colorIndex ?? -1) >= 0 && ($0.colorIndex ?? -1) <= 7 } == true)
    }

    func testLiveRoomOpenDecodesProjectedRowsAndPaging() throws {
        let response = try decode(RoomOpenResponse.self, from: resource("room-open-live.json"))

        XCTAssertEqual(response.changeEvents, true)
        XCTAssertEqual(response.context?.routing, "everyone")
        XCTAssertEqual(response.driver?.maxRounds, 3)
        XCTAssertEqual(response.driver?.maxContinues, 5)
        XCTAssertEqual(response.capabilities?.maxLogLimit, 500)
        XCTAssertEqual(response.room?.members?.count, 6)
        XCTAssertTrue(response.presence?.isEmpty == true)
        XCTAssertTrue(response.pendingActions?.isEmpty == true)

        let rows = try XCTUnwrap(response.rows)
        XCTAssertEqual(rows.compactMap(\.id), ["r1", "r2", "r5", "r6", "r8", "r9"])
        XCTAssertEqual(rows[0].role, "user")
        XCTAssertEqual(rows[0].content, "hi!")
        XCTAssertEqual(rows[0].kind, "message.user")
        XCTAssertEqual(rows[0].seq, 1)

        XCTAssertEqual(rows[1].role, "assistant")
        XCTAssertEqual(rows[1].speaker?.memberId, "lumiere2")
        XCTAssertEqual(rows[1].speaker?.displayName, "Lumière · Thorns & Theory")
        XCTAssertEqual(rows[1].roundIndex, 0)
        XCTAssertEqual(rows[1].memberIndex, 0)
        XCTAssertTrue(rows[1].taskId?.hasPrefix("dtask:") == true)

        let stop = try XCTUnwrap(rows.first { $0.id == "r8" })
        XCTAssertEqual(stop.role, "system")
        XCTAssertEqual(stop.tone, "room")
        XCTAssertEqual(stop.summary, "Stop requested")
        XCTAssertTrue(stop.detail?.contains("cancel_id") == true)

        let cancelled = try XCTUnwrap(rows.first { $0.id == "r9" })
        XCTAssertEqual(cancelled.kind, "turn.cancelled")
        XCTAssertEqual(cancelled.speaker?.memberId, "strategist")
        XCTAssertEqual(cancelled.summary, "strategist was cancelled")

        let paging = try XCTUnwrap(response.paging)
        XCTAssertEqual(paging.mode, "latest")
        XCTAssertEqual(paging.cursor, 9)
        XCTAssertEqual(paging.oldestSeq, 1)
        XCTAssertEqual(paging.newestSeq, 9)
        XCTAssertEqual(paging.hasMore, false)
        XCTAssertEqual(paging.hasOlder, false)
        XCTAssertEqual(paging.hasNewer, false)
        XCTAssertEqual(paging.limit, 100)
    }

    func testLiveStatusOnlyOpenKeepsPresenceAndPagingButNoRows() throws {
        let response = try decode(RoomOpenResponse.self, from: resource("room-open-status-live.json"))

        XCTAssertTrue(response.rows?.isEmpty == true)
        XCTAssertTrue(response.presence?.isEmpty == true)
        XCTAssertTrue(response.pendingActions?.isEmpty == true)
        XCTAssertEqual(response.room?.state, "idle")
        XCTAssertEqual(response.driver?.working, false)
        XCTAssertEqual(response.paging?.latestSeq, 9)
        XCTAssertNil(response.paging?.oldestSeq)
        XCTAssertNil(response.paging?.newestSeq)
        XCTAssertEqual(response.paging?.hasMore, false)
    }

    func testLiveBackwardPageDecodesOlderCursorSemantics() throws {
        let response = try decode(RoomOpenResponse.self, from: resource("room-open-backward-live.json"))
        let paging = try XCTUnwrap(response.paging)

        XCTAssertEqual(paging.mode, "backward")
        XCTAssertEqual(paging.cursor, 9) // the head cursor stays the room head on scrollback reads
        XCTAssertEqual(paging.oldestSeq, 3)
        XCTAssertEqual(paging.newestSeq, 5)
        XCTAssertEqual(paging.hasMore, true)
        XCTAssertEqual(paging.hasOlder, true)
        XCTAssertEqual(paging.hasNewer, true)

        // seq 3 and 4 are turn bookkeeping projected away; seq 5 is the one visible row.
        XCTAssertEqual(response.rows?.compactMap(\.id), ["r5"])
        XCTAssertEqual(response.rows?.first?.content, "just created this group, what's up everyone?")
    }

    func testProjectedApprovalRowParsesIntoRoomControlArguments() throws {
        let arguments = #"{"description":"producer wants to use the browser","command":"browser open","canonical":true,"room":true,"room_id":"room-1","promptId":"req-9","request_id":"req-9","member_id":"producer","task_id":"dtask:abc","execution_generation":4,"choices":["once","deny"]}"#
        let escaped = arguments
            .replacingOccurrences(of: "\\", with: "\\\\")
            .replacingOccurrences(of: "\"", with: "\\\"")
            .replacingOccurrences(of: "\n", with: "\\n")
        let rowJSON = """
        {
          "id":"approval-room-1-req-9",
          "role":"assistant",
          "speaker":{"memberId":"producer","profile":"producer","handle":"producer","displayName":"producer","colorIndex":0},
          "taskId":"dtask:abc",
          "toolCalls":[{"id":"room-approval-req-9","type":"function","function":{"name":"hermes_prompt_approval","arguments":"\(escaped)"}}]
        }
        """
        let row = try decode(RoomTranscriptRow.self, from: rowJSON)

        let approval = try XCTUnwrap(RoomApproval.parse(row))
        XCTAssertEqual(approval.memberId, "producer")
        XCTAssertEqual(approval.taskId, "dtask:abc")
        XCTAssertEqual(approval.requestId, "req-9")
        XCTAssertEqual(approval.generation, 4)
        XCTAssertEqual(approval.prompt.question, "producer wants to use the browser")
        XCTAssertEqual(approval.prompt.detail, "browser open")
        XCTAssertEqual(approval.prompt.choices.map(\.value), ["once", "deny"])
    }

    func testRoomPresenceAndNotAdmittedShapesDecode() throws {
        let presence = try decode(RoomPresenceEntry.self, from: """
        {"memberId":"coach","status":"running","threadId":"room-1","roundIndex":1,"startedAt":1795745800.5,"tool":"browser","progressAt":1795745810.25,"speaker":{"memberId":"coach","profile":"coach","handle":"coach","displayName":"coach","colorIndex":2},"label":"coach · running · browser"}
        """)
        XCTAssertEqual(presence.memberId, "coach")
        XCTAssertEqual(presence.status, "running")
        XCTAssertEqual(presence.roundIndex, 1)
        XCTAssertEqual(presence.tool, "browser")
        XCTAssertEqual(presence.label, "coach · running · browser")
        XCTAssertEqual(presence.speaker?.colorIndex, 2)

        let refusal = try decode(RoomErrorResponse.self, from: """
        {"error":"Unknown room member: nobody","admitted":false,"reason":"unknown_mention","text":"hi @nobody","eventId":"4f5933d0-82a1-46cf-ae32-dd9f6245dfc7"}
        """)
        XCTAssertEqual(refusal.admitted, false)
        XCTAssertEqual(refusal.reason, "unknown_mention")
        XCTAssertEqual(refusal.text, "hi @nobody")
        XCTAssertEqual(refusal.eventId, "4f5933d0-82a1-46cf-ae32-dd9f6245dfc7")
    }

    func testEveryRoomResponseAllowsMissingFields() throws {
        let empty = "{}"
        _ = try decode(RoomErrorResponse.self, from: empty)
        _ = try decode(RoomListResponse.self, from: empty)
        _ = try decode(RoomOpenResponse.self, from: empty)
        _ = try decode(RoomCreateResponse.self, from: empty)
        _ = try decode(RoomSendResponse.self, from: empty)
        _ = try decode(RoomControlResponse.self, from: empty)
        _ = try decode(RoomMembersResponse.self, from: empty)
        _ = try decode(RoomRenameResponse.self, from: empty)
        _ = try decode(RoomContextResponse.self, from: empty)
        _ = try decode(RoomDisbandResponse.self, from: empty)
        _ = try decode(RoomChangeEvent.self, from: empty)
        XCTAssertNil(try decode(RoomSummary.self, from: empty).roomId)
        XCTAssertFalse(try decode(RoomTranscriptRow.self, from: empty).toolCalls?.isEmpty == false)
    }
}
