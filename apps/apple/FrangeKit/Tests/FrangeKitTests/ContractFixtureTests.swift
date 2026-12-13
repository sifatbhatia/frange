import Foundation
import XCTest
@testable import FrangeKit

/// The shared pure-contract fixtures in tests-shared/contracts — the same canonical cases the
/// Windows, Android and bridge suites run. Cron cases evaluate CronContract, media cases evaluate
/// MediaRef.parse, and the reconnect case pins Reconnect.backoff to the shared ladder.
/// Fixtures are located by walking up from this file's compile-time path, like SharedFixtureTests.
final class ContractFixtureTests: XCTestCase {

    private static let fixtureRoot: URL = {
        var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        while true {
            let candidate = dir.appendingPathComponent("tests-shared/contracts", isDirectory: true)
            var isDirectory: ObjCBool = false
            if FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDirectory), isDirectory.boolValue {
                return candidate
            }
            let parent = dir.deletingLastPathComponent()
            if parent.path == dir.path { fatalError("tests-shared/contracts not found above #filePath") }
            dir = parent
        }
    }()

    private func fixture(_ file: String) throws -> [String: Any] {
        let data = try Data(contentsOf: Self.fixtureRoot.appendingPathComponent(file))
        guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            throw NSError(domain: "ContractFixtures", code: 1, userInfo: [NSLocalizedDescriptionKey: "\(file) is not a JSON object"])
        }
        return json
    }

    private func str(_ dict: [String: Any], _ key: String) -> String? {
        dict[key] as? String
    }

    private func flag(_ dict: [String: Any], _ key: String) -> Bool {
        dict[key] as? Bool ?? false
    }

    // MARK: Cron cases

    func testCronCasesBuildTheCanonicalPayloads() throws {
        let fixture = try fixture("cron.json")
        guard let cases = fixture["cases"] as? [[String: Any]] else {
            XCTFail("cron.json: cases missing")
            return
        }
        XCTAssertFalse(cases.isEmpty, "cron.json: no cases")
        for testCase in cases {
            let name = str(testCase, "name") ?? "?"
            let op = str(testCase, "op") ?? ""
            let input = testCase["input"] as? [String: Any] ?? [:]
            let expectError = str(testCase, "expectError")

            do {
                let body = try buildCron(op: op, input: input, name: name)
                XCTAssertNil(expectError, "\(name): expected rejection '\(expectError ?? "")', got a payload")
                guard let rawExpect = testCase["expect"] as? [String: Any] else {
                    XCTFail("\(name): no expect")
                    continue
                }
                var want: [String: String] = [:]
                for (key, value) in rawExpect {
                    if let text = value as? String { want[key] = text }
                }
                var got: [String: String] = [:]
                for (key, value) in body {
                    if case let .string(text) = value { got[key] = text }
                }
                XCTAssertEqual(got, want, "\(name): payload")
            } catch let error as CronContractError {
                guard expectError != nil else {
                    XCTFail("\(name): unexpected rejection: \(error)")
                    continue
                }
                let wanted: CronContractError
                if op == "create" {
                    wanted = .scheduleAndPromptRequired
                } else if op == "mutation" {
                    wanted = .unsupportedAction
                } else {
                    wanted = .cronJobIdRequired
                }
                XCTAssertEqual(error, wanted, "\(name): wrong contract error")
            } catch {
                XCTFail("\(name): unexpected error: \(error)")
            }
        }
    }

    private func buildCron(op: String, input: [String: Any], name: String) throws -> [String: JSONValue] {
        switch op {
        case "create":
            return try CronContract.create(
                name: str(input, "name"),
                schedule: str(input, "schedule") ?? "",
                prompt: str(input, "prompt") ?? "",
                deliver: str(input, "deliver"))
        case "pause", "resume", "remove":
            guard let item = makeItem(input) else { throw CronContractError.cronJobIdRequired }
            return try CronContract.mutation(item: item, action: op)
        case "toggle":
            guard let item = makeItem(input) else { throw CronContractError.cronJobIdRequired }
            return try CronContract.mutation(item: item, action: flag(input, "enabled") ? "pause" : "resume")
        case "mutation":
            guard let item = makeItem(input) else { throw CronContractError.cronJobIdRequired }
            return try CronContract.mutation(item: item, action: str(input, "action") ?? "")
        default:
            XCTFail("\(name): unknown op \(op)")
            throw CronContractError.unsupportedAction
        }
    }

    /// Builds an AutomationItem through the parser, so the fixture's flat
    /// jobId/profile/enabled inputs land exactly as a bridge snapshot would.
    private func makeItem(_ input: [String: Any]) -> AutomationItem? {
        let jobId = str(input, "jobId")
        var fields: [String: JSONValue] = [
            "kind": .string(str(input, "kind") ?? "cron"),
            "id": .string(jobId.map { "cron:\($0)" } ?? "manual:1"),
            "title": .string("T"),
            "group": .string("paused"),
            "enabled": .bool(flag(input, "enabled")),
        ]
        if let jobId { fields["jobId"] = .string(jobId) }
        if let profile = str(input, "profile") { fields["scopedProfile"] = .string(profile) }
        let root: JSONValue = .object([
            "items": .array([.object(fields)]),
            "sources": .object([
                "cron": .object(["available": .bool(true)]),
                "kanban": .object(["available": .bool(false)]),
            ]),
            "boards": .array([]),
        ])
        return AutomationParser.parseSnapshot(root).items.first
    }

    // MARK: Media cases

    func testMediaCasesParseToTheCanonicalRefs() throws {
        let fixture = try fixture("media.json")
        guard let cases = fixture["cases"] as? [[String: Any]] else {
            XCTFail("media.json: cases missing")
            return
        }
        XCTAssertFalse(cases.isEmpty, "media.json: no cases")
        for testCase in cases {
            let name = str(testCase, "name") ?? "?"
            let at = "media/\(name)"
            XCTAssertTrue(testCase.keys.contains("expect"), "\(at): no expect key")
            let parsed = MediaRef.parse(str(testCase, "url") ?? "")

            if testCase["expect"] is NSNull {
                XCTAssertNil(parsed, "\(at): parse must reject")
                continue
            }
            guard let want = testCase["expect"] as? [String: Any] else {
                XCTFail("\(at): expect is not an object")
                continue
            }
            guard let ref = parsed else {
                XCTFail("\(at): parse returned nil")
                continue
            }
            if let id = want["id"] as? String { XCTAssertEqual(ref.id, id, "\(at) id") }
            if let text = want["name"] as? String { XCTAssertEqual(ref.name, text, "\(at) name") }
            if let mime = want["mime"] as? String { XCTAssertEqual(ref.mime, mime, "\(at) mime") }
            if let size = want["size"] as? Int { XCTAssertEqual(ref.size, size, "\(at) size") }
            if let isImage = want["isImage"] as? Bool { XCTAssertEqual(ref.isImage, isImage, "\(at) isImage") }
            if let isAudio = want["isAudio"] as? Bool { XCTAssertEqual(ref.isAudio, isAudio, "\(at) isAudio") }

            if (testCase["roundTrip"] as? Bool) == true {
                let encName = ref.name.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ref.name
                let encMime = ref.mime.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? ref.mime
                var rebuilt = "frange-media:\(ref.id)?n=\(encName)&t=\(encMime)"
                if ref.size >= 0 { rebuilt += "&s=\(ref.size)" }
                XCTAssertEqual(MediaRef.parse(rebuilt), ref, "\(at) roundTrip")
            }
        }
    }

    // MARK: Reconnect case

    func testReconnectCasePinsTheBackoffLadder() throws {
        let fixture = try fixture("reconnect.json")
        let ladder = (fixture["backoffSeconds"] as? [Any])?.compactMap { ($0 as? NSNumber)?.intValue } ?? []
        XCTAssertFalse(ladder.isEmpty, "reconnect.json: backoffSeconds missing")
        XCTAssertEqual(Reconnect.backoff, ladder.map { Duration.seconds(Double($0)) })
    }
}
