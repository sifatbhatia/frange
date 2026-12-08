import XCTest
@testable import FrangeKit

final class RoomCadenceTests: XCTestCase {
    private func memberRow(seq: Int64, id: String, speaker: String, text: String = "hello") -> RoomTranscriptRow {
        RoomTranscriptRow(
            id: id,
            role: "assistant",
            content: text,
            seq: seq,
            speaker: RoomSpeaker(memberId: speaker, handle: speaker, displayName: speaker, colorIndex: 1)
        )
    }

    private func userRow(seq: Int64, id: String, text: String = "hi") -> RoomTranscriptRow {
        RoomTranscriptRow(id: id, role: "user", content: text, seq: seq)
    }

    func testHistoryAndScrollbackRenderInstantly() {
        var cadence = RoomCadenceQueue(reducedMotion: false)
        cadence.markInitialOpen([
            ("m1", memberRow(seq: 10, id: "m1", speaker: "producer")),
            ("m2", memberRow(seq: 12, id: "m2", speaker: "copywriter")),
        ])
        XCTAssertEqual(cadence.openWatermarkSeq, 12)
        XCTAssertFalse(cadence.hasPending)
        XCTAssertFalse(cadence.isHidden("m1"))

        cadence.ingestHistory([("m0", memberRow(seq: 5, id: "m0", speaker: "strategist"))])
        XCTAssertFalse(cadence.hasPending)
        XCTAssertFalse(cadence.isHidden("m0"))
    }

    func testBatchOfThreeLiveRepliesRevealsSeriallyInSeqOrder() {
        var cadence = RoomCadenceQueue(reducedMotion: false)
        cadence.markInitialOpen([("u1", userRow(seq: 10, id: "u1"))])

        let enqueued = cadence.ingestLive([
            ("u2", userRow(seq: 11, id: "u2", text: "everyone weigh in")),
            ("m3", memberRow(seq: 14, id: "m3", speaker: "strategist", text: "Third")),
            ("m1", memberRow(seq: 12, id: "m1", speaker: "producer", text: "First")),
            ("m2", memberRow(seq: 13, id: "m2", speaker: "copywriter", text: "Second")),
        ])
        XCTAssertTrue(enqueued)
        XCTAssertFalse(cadence.isHidden("u2"))
        XCTAssertTrue(cadence.isHidden("m1"))
        XCTAssertTrue(cadence.isHidden("m2"))
        XCTAssertTrue(cadence.isHidden("m3"))
        XCTAssertEqual(cadence.pendingCount, 3)

        let typing = cadence.typingIndicators(presence: [])
        XCTAssertEqual(typing.count, 1)
        XCTAssertEqual(typing[0].label, "producer is typing…")

        XCTAssertEqual(cadence.revealNext()?.id, "m1")
        XCTAssertEqual(cadence.revealNext()?.id, "m2")
        XCTAssertEqual(cadence.revealNext()?.id, "m3")
        XCTAssertFalse(cadence.hasPending)
    }

    func testTypingIndicatorsTrackLivePresenceAndClearWhenPassed() {
        let cadence = RoomCadenceQueue(reducedMotion: false)
        let presence = [
            RoomPresenceEntry(
                memberId: "producer",
                status: "running",
                tool: "web_search",
                speaker: RoomSpeaker(memberId: "producer", displayName: "Producer", colorIndex: 2)
            ),
            RoomPresenceEntry(
                memberId: "builder",
                status: "stopping",
                speaker: RoomSpeaker(memberId: "builder", displayName: "Builder", colorIndex: 3)
            ),
        ]
        let indicators = cadence.typingIndicators(presence: presence)
        XCTAssertEqual(indicators.count, 1)
        XCTAssertEqual(indicators[0].label, "Producer is typing · web_search…")
        XCTAssertTrue(cadence.typingIndicators(presence: []).isEmpty)
    }

    func testReducedMotionRevealsInstantly() {
        var cadence = RoomCadenceQueue(reducedMotion: true)
        cadence.markInitialOpen([("u1", userRow(seq: 1, id: "u1"))])
        XCTAssertFalse(cadence.ingestLive([("m1", memberRow(seq: 2, id: "m1", speaker: "producer"))]))
        XCTAssertFalse(cadence.hasPending)
        XCTAssertFalse(cadence.isHidden("m1"))
    }
}
