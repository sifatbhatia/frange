package app.frange.kit

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class AutomationParserTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun parsesUnifiedSnapshotAndFiltersHonestly() {
        val el = json.parseToJsonElement(
            """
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
            """.trimIndent(),
        )
        val snap = AutomationParser.parseSnapshot(el)
        assertEquals(2, snap.items.size)
        assertTrue(snap.items[1].subtitle.contains("queued (no timer)"))
        assertEquals(1, AutomationParser.filterByGroup(snap.items, "needs_you").size)
        assertEquals(1, AutomationParser.filterByGroup(snap.items, "paused").size)
        val summary = AutomationParser.buildSourceSummary(snap)
        assertTrue(summary.contains("Cron: launch-profile store"))
        assertTrue(summary.contains("3 archived"))
    }
}
