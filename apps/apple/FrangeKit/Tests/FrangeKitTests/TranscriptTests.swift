import Foundation
import XCTest
@testable import FrangeKit

final class TranscriptTests: XCTestCase {
    func testReplayedApprovalAppearsOnceAndSettlesRemotely() {
        var chat = Transcript()
        let approval = JSONValue.object(["kind": .string("approval"), "prompt_id": .string("p"),
                                         "execution_generation": .number(9), "command": .string("example")])
        chat.reconcilePrompts([approval])
        chat.reconcilePrompts([approval])
        chat.reconcilePrompts(nil)
        XCTAssertEqual(chat.items.count, 1)
        guard case let .prompt(open) = chat.items.first?.content else { return XCTFail("Missing approval") }
        XCTAssertTrue(open.isOpen)
        XCTAssertEqual(open.generation, 9)
        chat.reconcilePrompts([])
        guard case let .prompt(closed) = chat.items.first?.content else { return XCTFail("Missing approval") }
        XCTAssertFalse(closed.isOpen)
        chat.reconcilePrompts([.object(["kind": .string("approval"), "prompt_id": .string("p"),
                                        "execution_generation": .number(10)])])
        chat.settlePrompt("p", generation: 9, answer: "late response")
        guard case let .prompt(next) = chat.items.first?.content else { return XCTFail("Missing approval") }
        XCTAssertEqual(chat.items.count, 1)
        XCTAssertTrue(next.isOpen)
        XCTAssertEqual(next.generation, 10)
    }

    func testTextAndToolsKeepTheirSegmentOrder() throws {
        let start = Date(timeIntervalSince1970: 100)
        var transcript = Transcript()
        transcript.appendUser("Do the work")
        transcript.beginRun(at: start)
        XCTAssertTrue(transcript.isRunning)
        XCTAssertEqual(transcript.items.count, 2)
        for event: RunEvent in [
            .runStarted(nil), .textStart(id: "m0"), .textDelta(id: "m0", delta: "First"),
            .textEnd(id: "m0"), .reasoningDelta("Checking"), .reasoningEnd,
            .toolStart(id: "t0-call", name: "hermes_web_search"), .toolArgs(id: "t0-call", delta: "{}"),
            .toolEnd(id: "t0-call")
        ] {
            transcript.apply(event, at: start.addingTimeInterval(1))
        }
        transcript.apply(.textStart(id: "m1"), at: start.addingTimeInterval(5))
        transcript.apply(.toolResult(id: "t0-call", content: "found"), at: start.addingTimeInterval(6))
        transcript.apply(.textDelta(id: "m1", delta: "Second"), at: start.addingTimeInterval(6))
        transcript.apply(.runFinished, at: start.addingTimeInterval(7))

        XCTAssertTrue(transcript.heardReply)
        XCTAssertFalse(transcript.isRunning)
        XCTAssertEqual(transcript.items.count, 4)
        XCTAssertEqual(transcript.items[1].id, "m0")
        XCTAssertEqual(transcript.items[1].content, .assistant(text: "First", streaming: false))
        guard case let .work(work) = transcript.items[2].content else { return XCTFail("Expected work between segments") }
        XCTAssertEqual(work.label, "Worked for 4 seconds")
        XCTAssertEqual(work.entries.map(\.text), ["Checking", "{}"])
        XCTAssertEqual(work.entries[1].kind, .tool(name: "web_search"))
        XCTAssertEqual(work.entries[1].result, "found")
        XCTAssertTrue(work.entries[1].done)
        XCTAssertEqual(transcript.items[3].id, "m1")
        XCTAssertEqual(transcript.items[3].content, .assistant(text: "Second", streaming: false))
    }

    func testReasoningGoesBeforeEmptyAssistantAndStopsOnFirstText() {
        var transcript = Transcript()
        let now = Date(timeIntervalSince1970: 100)
        transcript.apply(.textStart(id: "m0"), at: now)
        transcript.apply(.reasoningStart, at: now)
        transcript.apply(.reasoningDelta("Thought"), at: now)
        XCTAssertFalse(transcript.heardReply)
        transcript.apply(.textDelta(id: "m0", delta: "Answer"), at: now.addingTimeInterval(2))
        guard case let .work(work) = transcript.items.first?.content else { return XCTFail("Expected reasoning first") }
        XCTAssertEqual(work.label, "Thought for 2 seconds")
        XCTAssertTrue(transcript.heardReply)
        XCTAssertEqual(transcript.items.last?.content, .assistant(text: "Answer", streaming: true))
    }

    func testRemovingAnOptimisticSteerPreservesTheRestOfTheRun() {
        var transcript = Transcript()
        let now = Date(timeIntervalSince1970: 100)
        let original = transcript.appendUser("First")
        transcript.beginRun(at: now)
        let steer = transcript.appendUser("Follow-up")
        transcript.apply(.textStart(id: "reply"), at: now)
        transcript.removeUser(id: steer)
        transcript.removeUser(id: "reply")
        transcript.removeUser(id: "unknown")
        transcript.apply(.textDelta(id: "reply", delta: "Still streaming"), at: now)
        XCTAssertEqual(transcript.items.map(\.id), [original, "reply"])
        XCTAssertEqual(transcript.items.last?.content, .assistant(text: "Still streaming", streaming: true))
    }

    func testApprovalAndClarifyOpenAndSettle() {
        var transcript = Transcript()
        let now = Date(timeIntervalSince1970: 100)
        transcript.apply(.toolStart(id: "a", name: "hermes_prompt_approval"), at: now)
        transcript.apply(.toolArgs(id: "a", delta: #"{"promptId":"approval","description":"Confirm action","#), at: now)
        transcript.apply(.toolArgs(id: "a", delta: #""path":"file","execution_generation":4,"choices":["deny","once"]}"#), at: now)
        transcript.apply(.toolEnd(id: "a"), at: now)
        guard case let .prompt(approval) = transcript.items.first?.content else { return XCTFail("Expected approval") }
        XCTAssertTrue(approval.isOpen)
        XCTAssertEqual(approval.kind, .approval)
        XCTAssertEqual(approval.question, "Confirm action")
        XCTAssertEqual(approval.detail, "file")
        XCTAssertEqual(approval.generation, 4)
        XCTAssertEqual(approval.choices.map(\.value), ["once", "deny"])

        transcript.apply(.toolStart(id: "c", name: "hermes_prompt_clarify"), at: now)
        transcript.apply(.toolArgs(id: "c", delta: #"{"prompt_id":"clarify","question":"Which?","questions":[{"choices":["this","that"]}]}"#), at: now)
        transcript.apply(.toolEnd(id: "c"), at: now)
        guard case let .prompt(clarify) = transcript.items.last?.content else { return XCTFail("Expected clarify") }
        XCTAssertEqual(clarify.kind, .clarify)
        XCTAssertEqual(clarify.choices.map(\.label), ["this", "that"])

        transcript.apply(.custom(name: "hermes.request.settled", value: .object(["promptId": .string("approval")])), at: now)
        guard case let .prompt(settled) = transcript.items.first?.content else { return XCTFail("Expected settled approval") }
        XCTAssertFalse(settled.isOpen)
        XCTAssertEqual(settled.answer, "handled on another device")
        XCTAssertEqual(transcript.items.last?.content, .prompt(clarify))
    }

    func testEmptyRunAndMalformedPromptDoNotLeaveWorkOrPrompt() {
        var transcript = Transcript()
        let now = Date(timeIntervalSince1970: 100)
        transcript.beginRun(at: now)
        transcript.apply(.toolStart(id: "a", name: "hermes_prompt_approval"), at: now)
        transcript.apply(.toolArgs(id: "a", delta: "{"), at: now)
        transcript.apply(.toolEnd(id: "a"), at: now)
        transcript.apply(.runFinished, at: now)
        XCTAssertTrue(transcript.items.isEmpty)
        XCTAssertFalse(transcript.heardReply)
        XCTAssertFalse(transcript.isRunning)
    }

    func testRunErrorAndActivityReplacement() throws {
        let now = Date(timeIntervalSince1970: 100)
        var transcript = Transcript()
        for html in ["a", "b"] {
            let json = #"{"type":"ACTIVITY_SNAPSHOT","messageId":"card","activityType":"open-generative-ui","content":{"html":"\#(html)"}}"#
            transcript.apply(try JSONDecoder().decode(RunEvent.self, from: Data(json.utf8)), at: now)
        }
        transcript.beginRun(at: now)
        transcript.apply(.runError("offline"), at: now)
        XCTAssertFalse(transcript.isRunning)
        XCTAssertEqual(transcript.items.count, 2)
        guard case let .activity(card) = transcript.items.first?.content else { return XCTFail("Expected card") }
        XCTAssertEqual(card.html, "b")
        XCTAssertEqual(transcript.items.last?.content, .note(text: "offline", isError: true))
    }

    // The hermes.reaction row-targeting cases now run from the shared canonical fixtures in
    // tests-shared/transcript/scenarios — see SharedFixtureTests. Add reaction cases there, not here.
}
