package app.frange.kit

import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class BotDetailParserTest {
    private val json = Json { ignoreUnknownKeys = true }

    @Test
    fun parsesProfileDescribePayload() {
        val el = json.parseToJsonElement(
            """
            {
              "name": "artdirector",
              "description": "Visual systems lead",
              "soul": "Sharp eye, zero slop.",
              "model": { "provider": "openrouter", "default": "anthropic/claude-sonnet-4" },
              "toolsets_pinned": true,
              "skills": [
                { "name": "brand-guidelines", "enabled": true },
                { "name": "legacy", "enabled": false }
              ],
              "toolsets": [
                { "name": "browser", "label": "Browser", "description": "Stealth browser", "tool_count": 4, "enabled": true }
              ],
              "mcp_servers": [
                { "name": "penpot", "enabled": true, "transport": "stdio" }
              ]
            }
            """.trimIndent(),
        )
        val detail = BotDetailParser.parseProfile(el)
        assertEquals("artdirector", detail.name)
        assertEquals("Visual systems lead", detail.description)
        assertEquals("Sharp eye, zero slop.", detail.soul)
        assertEquals("openrouter", detail.modelProvider)
        assertEquals("anthropic/claude-sonnet-4", detail.modelDefault)
        assertTrue(detail.toolsetsPinned)
        assertEquals(2, detail.skills.size)
        assertEquals("disabled", detail.skills[1].stateText)
        assertEquals(1, detail.toolsets.size)
        assertEquals("browser  ·  4 tools  ·  enabled", detail.toolsets[0].detail)
        assertEquals(1, detail.mcpServers.size)
        assertEquals("stdio  ·  enabled", detail.mcpServers[0].detail)
    }

    @Test
    fun parsesCronJobsAndScopedProof() {
        val el = json.parseToJsonElement(
            """
            {
              "scoped": "strategist",
              "jobs": [
                {
                  "job_id": "b16005d960a5",
                  "name": "journal-neon-pulse",
                  "schedule": "0 6 * * *",
                  "enabled": false,
                  "state": "paused",
                  "last_status": "ok"
                }
              ]
            }
            """.trimIndent(),
        )
        assertEquals("strategist", BotDetailParser.cronScoped(el))
        val jobs = BotDetailParser.parseCronJobs(el)
        assertEquals(1, jobs.size)
        assertTrue(jobs[0].paused)
        assertEquals("resume", jobs[0].actionLabel)
        assertTrue(jobs[0].detail.contains("paused"))
    }

    @Test
    fun presenceFromResumePrioritizesNeedsAnswerOverWorkingOverIdle() {
        assertEquals(BotPresenceState.Unknown, BotDetailParser.presenceFromResume(null))

        val needsAnswer = json.parseToJsonElement("""{ "running": true, "prompts": [{ "id": "p1" }] }""")
        assertEquals(BotPresenceState.NeedsAnswer, BotDetailParser.presenceFromResume(needsAnswer))

        val working = json.parseToJsonElement("""{ "running": false, "pending": [{ "status": "queued" }] }""")
        assertEquals(BotPresenceState.Working, BotDetailParser.presenceFromResume(working))

        val idle = json.parseToJsonElement("""{ "running": false, "prompts": [], "pending": [] }""")
        assertEquals(BotPresenceState.Idle, BotDetailParser.presenceFromResume(idle))
    }

    @Test
    fun selectPresenceAccessNeverCreatesSessionsForUnknownCanonicalId() {
        val threads = listOf(
            BotThreadReference(threadId = "t-old", sessionId = "s-old", profile = "strategist", createdAt = 10.0),
            BotThreadReference(threadId = "t-new", sessionId = "s-new", profile = "strategist", createdAt = 20.0),
            BotThreadReference(threadId = "t-can", sessionId = "canon-1", profile = "copywriter", createdAt = 5.0),
        )

        val exact = BotDetailParser.selectPresenceAccess("copywriter", "canon-1", threads)
        assertEquals(BotPresenceAccessKind.DirectThread, exact.kind)
        assertEquals("t-can", exact.threadId)

        val owned = BotDetailParser.selectPresenceAccess("strategist", null, threads)
        assertEquals(BotPresenceAccessKind.DirectThread, owned.kind)
        assertEquals("t-new", owned.threadId)

        val openFirst = BotDetailParser.selectPresenceAccess("builder", "canon-builder", threads)
        assertEquals(BotPresenceAccessKind.OpenBotFirst, openFirst.kind)
        assertEquals("canon-builder", openFirst.threadId)

        val unavailable = BotDetailParser.selectPresenceAccess("builder", null, threads)
        assertEquals(BotPresenceAccessKind.Unavailable, unavailable.kind)
        assertNull(unavailable.threadId)

        // Default profile without canonical match does not hijack arbitrary threads
        val defaultUnavail = BotDetailParser.selectPresenceAccess("default", null, threads)
        assertEquals(BotPresenceAccessKind.Unavailable, defaultUnavail.kind)
        assertFalse(defaultUnavail.threadId != null)
    }
}
