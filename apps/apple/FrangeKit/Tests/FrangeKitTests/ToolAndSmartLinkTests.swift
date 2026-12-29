import XCTest
@testable import FrangeKit

final class ToolAndSmartLinkTests: XCTestCase {
    func testReasoningChoicesRespectProviderLimits() throws {
        let data = Data(#"{"capabilities":{"a":{"reasoning_efforts":["none","HIGH","high","unknown"],"can_disable_reasoning":false},"b":{"reasoning":false}}}"#.utf8)
        let provider = try JSONDecoder().decode(ModelProvider.self, from: data)
        XCTAssertEqual(provider.reasoningChoices(for: "a-900k"), ["high"])
        XCTAssertEqual(provider.reasoningChoices(for: "b"), [])
    }

    func testVisionCard() {
        let args = #"{"image_url":"C:/My Project/try-b.jpg","question":"Which cat?"}"#
        let result = "{\"success\":true,\"analysis\":\"## Image overview\\n\\nTwo cats\"}"
        let rows = ToolPresentation.lines(name: "hermes_vision_analyze", args: args, result: result)
        XCTAssertEqual(rows.first?.filePath, "C:/My Project/try-b.jpg")
        XCTAssertEqual(rows.last?.kind, "markdown")
        XCTAssertEqual(rows.last?.text, "## Image overview\n\nTwo cats")
    }

    func testImageGenerateFormattingAndPartialJson() {
        let args = #"{"aspect_ratio":"landscape","prompt":"WIDE HORIZONTAL LANDSCAPE comic panel, 3:2 aspect ratio\nParagraph two","references":["a.png","b.png"]}"#
        let res = #"{"image_path":"C:\\Users\\sifat\\out.png"}"#
        XCTAssertEqual(ToolPresentation.title(for: "hermes_image_generate"), "Generate image")
        let lines = ToolPresentation.lines(name: "hermes_image_generate", args: args, result: res)
        XCTAssertEqual(lines.count, 4)
        XCTAssertEqual(lines[0].label, "Aspect ratio")
        XCTAssertEqual(lines[0].text, "Landscape")
        XCTAssertEqual(lines[1].label, "Prompt")
        XCTAssertTrue(lines[1].fullText?.contains("Paragraph two") == true)
        XCTAssertEqual(lines[2].text, "2 images")
        XCTAssertEqual(lines[3].label, "Result")

        let partial = ToolPresentation.lines(name: "image_generate", args: #"{"aspect_ratio":"landscape","prompt":"WIDE"#)
        XCTAssertEqual(partial.first?.text, "Landscape")
    }

    func testQuotedWindowsPathWithLineOutsideQuotes() {
        let line = #"See "C:\My Project Notes\scene script.ts":2:7."#
        let file = #"C:\My Project Notes\scene script.ts"#
        let label = #""C:\My Project Notes\scene script.ts":2:7"#
        XCTAssertEqual(SmartLinks.parse(line), [
            .text("See "), .file(text: label, path: file, line: 2, endLine: nil, column: 7), .text("."),
        ])
    }

    func testSmartLinksRoundTripAndFalsePositiveRejection() {
        let text = #"See src/App.tsx:1526:8, ChatModel.swift#L821-L874, "C:\Program Files\App\note.md", and https://example.com/docs. Ratio 3:2 at 17:12:13."#
        let segs = SmartLinks.parse(text)
        let files = segs.compactMap { seg -> (String, Int?, Int?)? in
            if case .file(_, let p, let l1, let l2, _) = seg { return (p, l1, l2) }
            return nil
        }
        XCTAssertEqual(files.count, 3)
        XCTAssertEqual(files[0].0, "src/App.tsx")
        XCTAssertEqual(files[0].1, 1526)
        XCTAssertEqual(files[1].0, "ChatModel.swift")
        XCTAssertEqual(files[1].1, 821)
        XCTAssertEqual(files[1].2, 874)
        XCTAssertEqual(files[2].0, #"C:\Program Files\App\note.md"#)
    }

    func testStopRedirectFenceRejectsChatSwitchMissingDestinationAndOffline() {
        let fence = TurnControlFence(threadID: "t-1", destinationKey: "session:s-1", finishedRuns: 2)
        // Matching online idle -> allowed
        XCTAssertTrue(fence.allowsReplacement(currentThreadID: "t-1", currentDestinationKey: "session:s-1", currentFinishedRuns: 2, offlineFallback: false, running: false))
        // Switched chat during stop/redirect -> rejected
        XCTAssertFalse(fence.allowsReplacement(currentThreadID: "t-2", currentDestinationKey: "session:s-2", currentFinishedRuns: 2, offlineFallback: false, running: false))
        // Same threadID but different destination identity -> rejected
        XCTAssertFalse(fence.allowsReplacement(currentThreadID: "t-1", currentDestinationKey: "bot:devon", currentFinishedRuns: 2, offlineFallback: false, running: false))
        // Offline fallback cannot prove idle -> rejected
        XCTAssertFalse(fence.allowsReplacement(currentThreadID: "t-1", currentDestinationKey: "session:s-1", currentFinishedRuns: 2, offlineFallback: true, running: false))
        // Missing destination cannot prove idle -> rejected
        let noDest = TurnControlFence(threadID: "t-1", destinationKey: nil, finishedRuns: 2)
        XCTAssertFalse(noDest.allowsReplacement(currentThreadID: "t-1", currentDestinationKey: nil, currentFinishedRuns: 2, offlineFallback: false, running: false))
    }
}
