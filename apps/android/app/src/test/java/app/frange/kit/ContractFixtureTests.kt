package app.frange.kit

import java.io.File
import java.net.URLEncoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * The shared pure-contract fixtures in tests-shared/contracts — the same canonical cases the
 * Windows, Apple and bridge suites run. Cron cases evaluate CronContract, media cases evaluate
 * MediaRef.parse, and the reconnect case pins Reconnect.backoffMs to the shared ladder.
 */
class ContractFixtureTests {

    companion object {
        private fun locateFixtureRoot(): File {
            val start = System.getProperty("user.dir") ?: error("no user.dir")
            var dir = File(start).absoluteFile
            while (true) {
                val candidate = File(dir, "tests-shared/contracts")
                if (candidate.isDirectory) return candidate
                dir = dir.parentFile ?: error("tests-shared/contracts not found above $start")
            }
        }

        val fixtureRoot: File by lazy { locateFixtureRoot() }

        fun read(file: String) = BridgeJson.parseToJsonElement(File(fixtureRoot, file).readText()).obj!!

        private fun JsonObject?.str(key: String): String? = this?.get(key).str
        private fun JsonObject?.flag(key: String): Boolean = this?.get(key).bool ?: false
        private fun Map<String, JsonElement>.asStrings(): Map<String, String> =
            mapValues { (_, value) -> value.str.orEmpty() }
    }

    // ── Cron cases ─────────────────────────────────────────────────────────────

    @Test
    fun cronCasesBuildTheCanonicalPayloads() {
        val fixture = read("cron.json")
        val cases = fixture["cases"].arr
        assertTrue("cron.json: cases missing", !cases.isNullOrEmpty())
        for (caseElement in cases.orEmpty()) {
            val testCase = caseElement.obj!!
            val name = testCase.str("name") ?: "?"
            val op = testCase.str("op") ?: ""
            val input = testCase["input"].obj ?: error("$name: no input")
            val expectError = testCase.str("expectError")

            val body = try {
                when (op) {
                    "create" -> CronContract.create(
                        input.str("name"), input.str("schedule").orEmpty(),
                        input.str("prompt").orEmpty(), input.str("deliver"),
                    )
                    "pause", "resume", "remove" -> CronContract.mutation(cronItem(input), op)
                    "toggle" -> CronContract.mutation(
                        cronItem(input), if (input.flag("enabled")) "pause" else "resume",
                    )
                    "mutation" -> CronContract.mutation(cronItem(input), input.str("action").orEmpty())
                    else -> error("$name: unknown op $op")
                }
            } catch (e: IllegalArgumentException) {
                assertRejects(name, expectError, e)
                continue
            } catch (e: IllegalStateException) {
                assertRejects(name, expectError, e)
                continue
            }

            assertNull("$name: expected rejection '$expectError', got a payload", expectError)
            val want = testCase["expect"].obj?.entries?.associate { it.key to it.value.str.orEmpty() }
                ?: error("$name: no expect")
            assertEquals("$name: payload", want, body.asStrings())
        }
    }

    private fun assertRejects(name: String, expectError: String?, e: Exception) {
        assertTrue("$name: unexpected rejection: ${e.message}", expectError != null)
        assertTrue(
            "$name: message '${e.message}' does not contain '$expectError'",
            e.message?.contains(expectError!!) == true,
        )
    }

    private fun cronItem(input: JsonObject): AutomationItem = AutomationItem(
        kind = input.str("kind") ?: "cron",
        id = "cron:x",
        title = "T",
        group = "paused",
        jobId = input.str("jobId"),
        enabled = input.flag("enabled"),
        scopedProfile = input.str("profile"),
    )

    // ── Media cases ────────────────────────────────────────────────────────────

    @Test
    fun mediaCasesParseToTheCanonicalRefs() {
        val fixture = read("media.json")
        val cases = fixture["cases"].arr
        assertTrue("media.json: cases missing", !cases.isNullOrEmpty())
        for (caseElement in cases.orEmpty()) {
            val testCase = caseElement.obj!!
            val name = testCase.str("name") ?: "?"
            val at = "media/$name"
            assertTrue("$at: no expect key", testCase.containsKey("expect"))
            val parsed = MediaRef.parse(testCase.str("url").orEmpty())

            if (testCase["expect"] is JsonNull) {
                assertNull("$at: parse must reject", parsed)
                continue
            }

            assertNotNull("$at: parse returned null", parsed)
            val ref = parsed!!
            val want = testCase["expect"].obj!!
            want.str("id")?.let { assertEquals("$at id", it, ref.id) }
            want.str("name")?.let { assertEquals("$at name", it, ref.name) }
            want.str("mime")?.let { assertEquals("$at mime", it, ref.mime) }
            want["size"].num?.let { assertEquals("$at size", it.toLong(), ref.size) }
            want["isImage"].bool?.let { assertEquals("$at isImage", it, ref.isImage) }
            want["isAudio"].bool?.let { assertEquals("$at isAudio", it, ref.isAudio) }

            if (testCase.flag("roundTrip")) {
                fun enc(value: String) = URLEncoder.encode(value, "UTF-8")
                val rebuilt = buildString {
                    append("frange-media:").append(ref.id)
                    append("?n=").append(enc(ref.name))
                    append("&t=").append(enc(ref.mime))
                    if (ref.size >= 0) append("&s=").append(ref.size)
                }
                assertEquals("$at roundTrip", ref, MediaRef.parse(rebuilt))
            }
        }
    }

    // ── Reconnect case ─────────────────────────────────────────────────────────

    @Test
    fun reconnectCasePinsTheBackoffLadder() {
        val fixture = read("reconnect.json")
        val ladder = fixture["backoffSeconds"].arr?.mapNotNull { it.num?.toLong() } ?: emptyList()
        assertTrue("reconnect.json: backoffSeconds missing", ladder.isNotEmpty())
        assertEquals(ladder.map { it * 1000 }, Reconnect.backoffMs.toList())
    }
}
