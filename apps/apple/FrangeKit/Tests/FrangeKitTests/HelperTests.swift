import Foundation
import XCTest
@testable import FrangeKit

final class HistoryBuilderTests: XCTestCase {
    private func rows(_ json: String) throws -> [HistoryMessage] {
        try JSONDecoder().decode([HistoryMessage].self, from: Data(json.utf8))
    }

    func testAttachmentRefsBecomeChipsAndLeaveMessageText() {
        let text = """
        Count the rows
        @file:C:\\Users\\example\\uploads\\people.csv (12 tokens)

        --- Attached Context ---
        @file:C:\\Users\\example\\uploads\\people.csv (12 tokens)
        """
        let result = HistoryBuilder.splitAttachmentRefs(text)
        XCTAssertEqual(result.body, "Count the rows")
        XCTAssertEqual(result.files, ["people.csv"])

        let image = HistoryBuilder.splitAttachmentRefs("what is this?\n[User attached image: photo.png]")
        XCTAssertEqual(image.body, "what is this?")
        XCTAssertEqual(image.files, ["photo.png"])
    }

    func testCompanionNoteAndUnknownRowsNeverShow() throws {
        let items = HistoryBuilder.build(try rows(#"[{},{"role":"user","content":"hey\n\n[Companion app] Private environment info."}]"#))
        XCTAssertEqual(items.map(\.content), [.user(text: "hey", files: [])])
        XCTAssertTrue(HistoryBuilder.build(try rows(#"[{"role":"assistant","content":[]},{}]"#)).isEmpty)
    }

    func testThoughtsAndToolsFoldBeforeReply() throws {
        let items = HistoryBuilder.build(try rows("""
        [
          {"role":"user","content":"ping it","ts":100},
          {"role":"reasoning","content":"I should run ping","ts":101},
          {"role":"assistant","toolCalls":[{"id":"t1","function":{"name":"hermes_terminal","arguments":"{}"}}],"ts":102},
          {"role":"tool","toolCallId":"t1","content":"ok","ts":104},
          {"role":"assistant","content":"Average is 0 ms","ts":106}
        ]
        """))
        XCTAssertEqual(items.count, 3)
        XCTAssertEqual(items[0].content, .user(text: "ping it", files: []))
        guard case let .work(work) = items[1].content else { return XCTFail("Expected work") }
        XCTAssertEqual(work.entries.count, 2)
        XCTAssertEqual(work.entries[1].kind, .tool(name: "terminal"))
        XCTAssertEqual(work.entries[1].result, "ok")
        XCTAssertFalse(work.live)
        XCTAssertEqual(work.label, "Worked for 5 seconds")
        XCTAssertEqual(items[2].content, .assistant(text: "Average is 0 ms", streaming: false))
    }

    func testUntimedHistoryAndItemLimit() throws {
        let messages = try rows(#"[{"role":"user","content":"x"},{"role":"reasoning","content":"thinking"},{"role":"assistant","id":"reply","content":"y"}]"#)
        let items = HistoryBuilder.build(messages)
        guard case let .work(work) = items[1].content else { return XCTFail("Expected work") }
        XCTAssertEqual(work.label, "Thought")
        XCTAssertEqual(HistoryBuilder.build(messages, limit: 1).map(\.id), ["reply"])
        XCTAssertTrue(HistoryBuilder.build(messages, limit: 0).isEmpty)
    }
}

final class HelperTests: XCTestCase {
    func testModelNamesAreReadable() {
        XCTAssertEqual(ModelNames.pretty("deepseek-v4.1-flash-1017"), "DeepSeek V4.1 Flash")
        XCTAssertEqual(ModelNames.pretty("qwen3.7-max"), "Qwen3.7 Max")
        XCTAssertEqual(ModelNames.pretty("vendor/some-model-0902"), "Some Model")
        XCTAssertEqual(ModelNames.pretty(nil), "Model")
    }

    func testModelLabelsTellLookalikesApart() {
        let labels = ModelNames.labels(["deepseek-v4-flash", "deepseek-v4-flash-0731", "qwen3.7-max"], names: [:])
        XCTAssertEqual(labels["deepseek-v4-flash"], "DeepSeek V4 Flash · deepseek-v4-flash")
        XCTAssertEqual(labels["deepseek-v4-flash-0731"], "DeepSeek V4 Flash · deepseek-v4-flash-0731")
        XCTAssertEqual(labels["qwen3.7-max"], "Qwen3.7 Max")
    }

    func testPairingAddressesAndLinks() {
        XCTAssertEqual(Pairing.normalizeBaseURL("localhost")?.absoluteString, "http://localhost:8787")
        XCTAssertEqual(Pairing.normalizeBaseURL("192.168.1.5:9000")?.absoluteString, "http://192.168.1.5:9000")
        XCTAssertEqual(Pairing.normalizeBaseURL("https://bridge.example.com")?.absoluteString, "https://bridge.example.com:8787")
        XCTAssertNil(Pairing.normalizeBaseURL("  "))
        XCTAssertNil(Pairing.normalizeBaseURL("ftp://bridge.example.com"))
        let qr = Pairing.parse("hermescompanion://pair?host=localhost%3A8787&token=test%2Btoken")
        let web = Pairing.parse("http://localhost:8787/#pair=test%2Btoken")
        XCTAssertEqual(qr?.baseURL.absoluteString, "http://localhost:8787")
        XCTAssertEqual(qr?.token, "test+token")
        XCTAssertEqual(qr, web)
        XCTAssertNil(Pairing.parse("hermescompanion://pair?host=localhost"))
        XCTAssertNil(Pairing.parse("http://localhost:8787/#pair="))
    }

    func testDurationsAreReadable() {
        XCTAssertEqual(Work.formatDuration(1), "1 second")
        XCTAssertEqual(Work.formatDuration(45), "45 seconds")
        XCTAssertEqual(Work.formatDuration(60), "1 minute")
        XCTAssertEqual(Work.formatDuration(75), "1 minute 15 s")
    }

    func testMarkdownBlocksAndStreamingFence() {
        let markdown = [
            "## Heading ##", "One paragraph", "on two lines", ">", "> quote", "",
            "- first", "  more", "- second", "4. numbered", "", "| A | B |",
            "| -- | :--: |", "| a | b |", "---", "~~~swift", "let x = 1"
        ].joined(separator: "\r\n")
        XCTAssertEqual(Markdown.parse(markdown), [
            .heading(level: 2, text: "Heading"), .paragraph("One paragraph\non two lines"), .quote("\nquote"),
            .unorderedList(["first\nmore", "second"]), .orderedList(start: 4, items: ["numbered"]),
            .table(header: ["A", "B"], rows: [["a", "b"]]), .rule,
            .code(language: "swift", text: "let x = 1", closed: false)
        ])
        XCTAssertEqual(Markdown.parse("  \n"), [])
        XCTAssertEqual(Markdown.parse("~~~\n~~~\nafter"), [.code(language: "", text: ""), .paragraph("after")])
        XCTAssertEqual(Markdown.parse(">"), [.quote("")])
    }

    func testCodeFenceTracksClosed() {
        XCTAssertEqual(Markdown.parse("before\n```py\nx = 1"), [
            .paragraph("before"), .code(language: "py", text: "x = 1", closed: false)
        ])
        XCTAssertEqual(Markdown.parse("```py\nx = 1\n```"), [
            .code(language: "py", text: "x = 1", closed: true)
        ])
        XCTAssertEqual(Markdown.parse("```\nx\n~~~\nafter"), [
            .code(language: "", text: "x\n~~~\nafter", closed: false)
        ])
    }
}
