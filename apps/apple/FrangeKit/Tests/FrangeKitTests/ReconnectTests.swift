import Foundation
import XCTest
@testable import FrangeKit

final class ReconnectTests: XCTestCase {
    func testBackoffIsHalfAMinuteOfTrying() {
        XCTAssertEqual(Reconnect.backoff, [.seconds(1), .seconds(2), .seconds(4), .seconds(8), .seconds(8), .seconds(8)])
    }

    func testTranscriptReplacedOnlyWithNewerHistory() {
        XCTAssertFalse(Reconnect.shouldReplaceTranscript(running: true, messageCount: 0))
        XCTAssertTrue(Reconnect.shouldReplaceTranscript(running: true, messageCount: 3))
        XCTAssertTrue(Reconnect.shouldReplaceTranscript(running: false, messageCount: 0))
    }

    func testUrlFailuresAreTransport() {
        XCTAssertTrue(Reconnect.isTransportFailure(URLError(.networkConnectionLost)))
        XCTAssertTrue(Reconnect.isTransportFailure(URLError(.timedOut)))
        XCTAssertTrue(Reconnect.isTransportFailure(URLError(.cannotConnectToHost)))
        XCTAssertTrue(Reconnect.isTransportFailure(URLError(.notConnectedToInternet)))
    }

    func testPosixResetsAreTransport() {
        XCTAssertTrue(Reconnect.isTransportFailure(NSError(domain: NSPOSIXErrorDomain, code: Int(ECONNRESET))))
    }

    func testBridgeAnswersAreNotTransport() {
        // The app's BridgeFailure is a plain error enum — never a URLError, never transport.
        struct BridgeAnswer: Error {}
        XCTAssertFalse(Reconnect.isTransportFailure(BridgeAnswer()))
        XCTAssertFalse(Reconnect.isTransportFailure(CancellationError()))
        XCTAssertFalse(Reconnect.isTransportFailure(URLError(.cancelled)))
    }
}
