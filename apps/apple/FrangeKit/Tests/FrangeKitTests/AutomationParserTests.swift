import XCTest
@testable import FrangeKit

final class AutomationParserTests: XCTestCase {
    func testParsesUnifiedSnapshotAndFiltersHonestly() throws {
        let val = try JSONDecoder().decode(JSONValue.self, from: Data("""
        {
          "items": [
            {
              "kind": "cron",
              "id": "cron:j1",
              "jobId": "j1",
              "title": "journal-neon-pulse",
              "group": "paused",
              "needsAttention": true,
              "enabled": false,
              "state": "paused",
              "schedule": "0 6 * * *",
              "lastError": "timeout"
            },
            {
              "kind": "kanban",
              "id": "kanban:tnt:t1",
              "boardSlug": "tnt",
              "boardName": "Thorns & Theory",
              "taskId": "t1",
              "title": "Draft copy",
              "group": "scheduled",
              "status": "scheduled",
              "assignee": "copywriter"
            }
          ],
          "sources": {
            "cron": { "available": true, "mode": "gateway", "scoped": null },
            "kanban": { "available": true, "mode": "local-readonly" }
          },
          "boards": [
            { "slug": "tnt", "name": "Thorns & Theory", "taskCount": 1, "archivedCount": 3 }
          ]
        }
        """.utf8))
        let snap = AutomationParser.parseSnapshot(val)
        XCTAssertEqual(snap.items.count, 2)
        XCTAssertTrue(snap.items[1].subtitle.contains("queued (no timer)"))
        XCTAssertEqual(AutomationParser.filterByGroup(snap.items, group: "needs_you").count, 1)
        XCTAssertEqual(AutomationParser.filterByGroup(snap.items, group: "paused").count, 1)
        let summary = AutomationParser.buildSourceSummary(snap)
        XCTAssertTrue(summary.contains("Cron: launch-profile store"))
        XCTAssertTrue(summary.contains("3 archived"))
    }
}
