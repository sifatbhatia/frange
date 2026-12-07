import Foundation
import XCTest
@testable import FrangeKit

/// The shared transcript fixtures in tests-shared/transcript — the same canonical cases the
/// Windows, Android and bridge suites run. History fixtures render through HistoryBuilder and
/// compare the outline; scenarios seed that history into a live Transcript and apply the events,
/// then compare the transcript state. Add a case by dropping a JSON file in the fixture
/// directories — these tests pick it up. Fixtures are located by walking up from this file's
/// compile-time path, so no copy step or resource manifest is needed.
final class SharedFixtureTests: XCTestCase {

    private static let fixtureRoot: URL = {
        var dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
        while true {
            let candidate = dir.appendingPathComponent("tests-shared/transcript", isDirectory: true)
            var isDirectory: ObjCBool = false
            if FileManager.default.fileExists(atPath: candidate.path, isDirectory: &isDirectory), isDirectory.boolValue {
                return candidate
            }
            let parent = dir.deletingLastPathComponent()
            if parent.path == dir.path { fatalError("tests-shared/transcript not found above #filePath") }
            dir = parent
        }
    }()

    private func fixtureFiles(_ kind: String) throws -> [(name: String, json: [String: Any])] {
        let dir = Self.fixtureRoot.appendingPathComponent(kind, isDirectory: true)
        let names = try FileManager.default.contentsOfDirectory(atPath: dir.path)
            .filter { $0.hasSuffix(".json") }.sorted()
        return try names.map { name in
            let data = try Data(contentsOf: dir.appendingPathComponent(name))
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                throw NSError(domain: "SharedFixtures", code: 1, userInfo: [NSLocalizedDescriptionKey: "\(name) is not a JSON object"])
            }
            return (name, json)
        }
    }

    /// Re-encode a JSONSerialization fragment so the Codable models can decode it.
    private func data(of value: Any) throws -> Data {
        try JSONSerialization.data(withJSONObject: value)
    }

    // MARK: History fixtures

    func testHistoryFixturesRenderTheCanonicalOutlines() throws {
        let files = try fixtureFiles("history")
        XCTAssertFalse(files.isEmpty, "no history fixtures found")
        for (name, fixture) in files {
            guard let rawMessages = fixture["messages"] else { XCTFail("\(name): no messages"); continue }
            let messages = try JSONDecoder().decode([HistoryMessage].self, from: data(of: rawMessages))
            let items = HistoryBuilder.build(messages)
            guard let expect = fixture["expect"] as? [String: Any] else { XCTFail("\(name): no expect"); continue }

            if let count = expect["itemCount"] as? Int {
                XCTAssertEqual(items.count, count, "\(name): item count")
            }
            if let outline = expect["items"] as? [[String: Any]] {
                assertOutline(items: items, outline: outline, where: name)
            }
            if let head = expect["head"] as? [[String: Any]] {
                XCTAssertGreaterThanOrEqual(items.count, head.count, "\(name): fewer items than the head outline")
                assertOutline(items: Array(items.prefix(head.count)), outline: head, where: "\(name) head")
            }
            if let tail = expect["tail"] as? [[String: Any]] {
                XCTAssertGreaterThanOrEqual(items.count, tail.count, "\(name): fewer items than the tail outline")
                assertOutline(items: Array(items.suffix(tail.count)), outline: tail, where: "\(name) tail")
            }
        }
    }

    private func assertOutline(items: [ChatItem], outline: [[String: Any]], where location: String) {
        XCTAssertEqual(items.count, outline.count, "\(location): outline count vs rendered items")
        guard items.count == outline.count else { return }
        for (index, want) in outline.enumerated() {
            let at = "\(location) item \(index) (\(want["kind"] as? String ?? "?"))"
            let item = items[index]
            if let reactions = want["reactions"] as? [String] {
                // Apple keeps reactions on every chat item, so this asserts uniformly across kinds.
                XCTAssertEqual(item.reactions, reactions, "\(at) reactions")
            }
            switch want["kind"] as? String {
            case "user":
                guard case let .user(text, files) = item.content else { XCTFail("\(at): not a user item"); continue }
                if let wantText = want["text"] as? String { XCTAssertEqual(text, wantText, "\(at) text") }
                if let wantFiles = want["files"] as? [String] { XCTAssertEqual(files, wantFiles, "\(at) files") }
                if let id = want["id"] as? String { XCTAssertEqual(item.id, id, "\(at) id") }
            case "assistant":
                guard case let .assistant(text, _) = item.content else { XCTFail("\(at): not an assistant item"); continue }
                if let wantText = want["text"] as? String { XCTAssertEqual(text, wantText, "\(at) text") }
                if let id = want["id"] as? String { XCTAssertEqual(item.id, id, "\(at) id") }
            case "work":
                guard case let .work(work) = item.content else { XCTFail("\(at): not a work item"); continue }
                if let label = want["label"] as? String { XCTAssertEqual(work.label, label, "\(at) label") }
                if let live = want["live"] as? Bool { XCTAssertEqual(work.live, live, "\(at) live") }
                if let entries = want["entries"] as? [[String: Any]] {
                    XCTAssertEqual(work.entries.count, entries.count, "\(at) entry count")
                    for (entryIndex, wantEntry) in entries.enumerated() where work.entries.indices.contains(entryIndex) {
                        let entry = work.entries[entryIndex]
                        let atEntry = "\(at) entry \(entryIndex)"
                        switch wantEntry["kind"] as? String {
                        case "reasoning":
                            XCTAssertEqual(entry.kind, .reasoning, "\(atEntry) kind")
                        case "tool":
                            if case .tool = entry.kind {} else { XCTFail("\(atEntry): not a tool entry") }
                            if let name = wantEntry["name"] as? String {
                                XCTAssertEqual(entry.kind, .tool(name: name), "\(atEntry) name")
                            }
                        default:
                            XCTFail("\(atEntry): unknown entry kind")
                        }
                        if let entryText = wantEntry["text"] as? String { XCTAssertEqual(entry.text, entryText, "\(atEntry) text") }
                        if wantEntry.keys.contains("result") {
                            if wantEntry["result"] is NSNull {
                                XCTAssertTrue((entry.result ?? "").isEmpty, "\(atEntry): expected no result, got '\(entry.result ?? "")'")
                            } else if let result = wantEntry["result"] as? String {
                                XCTAssertEqual(entry.result, result, "\(atEntry) result")
                            }
                        }
                        if let done = wantEntry["done"] as? Bool { XCTAssertEqual(entry.done, done, "\(atEntry) done") }
                        if let pending = wantEntry["pending"] as? Bool { XCTAssertEqual(entry.pending, pending, "\(atEntry) pending") }
                    }
                }
            case "activity":
                guard case let .activity(card) = item.content else { XCTFail("\(at): not an activity item"); continue }
                if let id = want["id"] as? String { XCTAssertEqual(item.id, id, "\(at) id") }
                if let status = want["status"] as? String { XCTAssertEqual(card.status, status, "\(at) status") }
                if let html = want["html"] as? String { XCTAssertEqual(card.html, html, "\(at) html") }
                if let height = want["initialHeight"] as? Double { XCTAssertEqual(card.initialHeight, height, "\(at) initialHeight") }
            case "system":
                guard case let .system(summary, detail) = item.content else { XCTFail("\(at): not a system item"); continue }
                if let id = want["id"] as? String { XCTAssertEqual(item.id, id, "\(at) id") }
                if let wantSummary = want["summary"] as? String { XCTAssertEqual(summary, wantSummary, "\(at) summary") }
                if let wantDetail = want["detail"] as? String { XCTAssertEqual(detail, wantDetail, "\(at) detail") }
            default:
                XCTFail("\(at): unknown outline kind")
            }
        }
    }

    // MARK: Scenario fixtures

    func testScenarioFixturesDriveTheTranscript() throws {
        let files = try fixtureFiles("scenarios")
        XCTAssertFalse(files.isEmpty, "no scenario fixtures found")
        for (name, fixture) in files {
            let seed = fixture["seed"] as? [String: Any] ?? [:]
            var seedItems: [ChatItem] = []
            if let rawHistory = seed["history"] {
                let messages = try JSONDecoder().decode([HistoryMessage].self, from: data(of: rawHistory))
                seedItems = HistoryBuilder.build(messages)
            }
            var transcript = Transcript(items: seedItems)
            var liveIds: [String] = []
            for text in seed["liveUser"] as? [String] ?? [] {
                liveIds.append(transcript.appendUser(text))
            }

            var at = 5000.0
            for rawEvent in fixture["events"] as? [Any] ?? [] {
                let event = try JSONDecoder().decode(RunEvent.self, from: data(of: rawEvent))
                transcript.apply(event, at: Date(timeIntervalSince1970: at))
                at += 1
            }

            guard let expect = fixture["expect"] as? [String: Any] else { XCTFail("\(name): no expect"); continue }
            var merged = expect.filter { $0.key != "platforms" }
            if let overrides = (expect["platforms"] as? [String: Any])?["apple"] as? [String: Any] {
                for (key, value) in overrides { merged[key] = value }
            }

            if let count = merged["itemCount"] as? Int {
                XCTAssertEqual(transcript.items.count, count, "\(name): item count")
            }
            if let reactions = merged["reactions"] as? [String: Any] {
                for (key, rawWant) in reactions.sorted(by: { $0.key < $1.key }) {
                    guard let want = rawWant as? [String] else { XCTFail("\(name): reactions for \(key) not a string array"); continue }
                    let id: String
                    if key.hasPrefix("live:"), let index = Int(key.dropFirst(5)) {
                        guard index < liveIds.count else { XCTFail("\(name): no live message for \(key)"); continue }
                        id = liveIds[index]
                    } else {
                        id = key
                    }
                    guard let item = transcript.items.first(where: { $0.id == id }) else {
                        XCTFail("\(name): no item \(id) for reaction expectation")
                        continue
                    }
                    XCTAssertEqual(item.reactions, want, "\(name): reactions on \(key)")
                }
            }
            if let systems = merged["system"] as? [[String: Any]] {
                let actual = transcript.items.enumerated().compactMap { index, item -> (Int, String, String)? in
                    guard case let .system(summary, detail) = item.content else { return nil }
                    return (index, summary, detail)
                }
                XCTAssertEqual(actual.count, systems.count, "\(name): system item count")
                for (i, want) in systems.enumerated() where i < actual.count {
                    let (position, summary, detail) = actual[i]
                    if let wantSummary = want["summary"] as? String { XCTAssertEqual(summary, wantSummary, "\(name): system \(i) summary") }
                    if let wantDetail = want["detail"] as? String { XCTAssertEqual(detail, wantDetail, "\(name): system \(i) detail") }
                    if let id = want["beforeAssistant"] as? String {
                        let reply = transcript.items.firstIndex { $0.id == id }
                        XCTAssertTrue(reply != nil && position < reply!, "\(name): system \(i) must paint ahead of \(id)")
                    }
                }
            }
            if let assistants = merged["assistant"] as? [String: Any] {
                for (id, rawWant) in assistants {
                    guard let want = rawWant as? [String: Any] else { continue }
                    guard let item = transcript.items.first(where: { $0.id == id }) else {
                        XCTFail("\(name): no assistant item \(id)")
                        continue
                    }
                    guard case let .assistant(text, streaming) = item.content else {
                        XCTFail("\(name): \(id) is not an assistant item")
                        continue
                    }
                    if let wantText = want["text"] as? String { XCTAssertEqual(text, wantText, "\(name): text of \(id)") }
                    if let wantStreaming = want["streaming"] as? Bool { XCTAssertEqual(streaming, wantStreaming, "\(name): streaming of \(id)") }
                }
            }
        }
    }
}
