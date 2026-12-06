import XCTest
@testable import FrangeKit

/// A history opened with lazyTools marks tool outputs the bridge holds; the entry fetches them when it opens.
final class LazyToolOutputTests: XCTestCase {
    func testPendingOutputIsMarkedNotFilled() throws {
        let json = #"""
        [{"role":"user","content":"list files"},
         {"role":"assistant","toolCalls":[{"id":"c9","type":"function","function":{"name":"terminal","arguments":"{}"}}]},
         {"role":"tool","toolCallId":"c9","content":"","contentPending":true},
         {"role":"assistant","content":"two files"}]
        """#
        let messages = try JSONDecoder().decode([HistoryMessage].self, from: Data(json.utf8))
        let entries = HistoryBuilder.build(messages).compactMap { item -> [Work.Entry]? in
            if case let .work(work) = item.content { return work.entries }
            return nil
        }.flatMap { $0 }
        let tool = try XCTUnwrap(entries.first { if case .tool = $0.kind { return true } else { return false } })
        XCTAssertTrue(tool.pending)
        XCTAssertTrue((tool.result ?? "").isEmpty)
    }
}
