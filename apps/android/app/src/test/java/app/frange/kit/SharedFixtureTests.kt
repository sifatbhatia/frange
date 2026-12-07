package app.frange.kit

import java.io.File
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * The shared transcript fixtures in tests-shared/transcript — the same canonical cases the
 * Windows, Apple and bridge suites run. History fixtures render through HistoryBuilder and
 * compare the outline; scenarios seed that history into a live Transcript and apply the
 * events, then compare the transcript state. Add a case by dropping a JSON file in the
 * fixture directories — these tests pick it up.
 */
class SharedFixtureTests {

    companion object {
        private fun locateFixtureRoot(): File {
            val start = System.getProperty("user.dir") ?: error("no user.dir")
            var dir = File(start).absoluteFile
            while (true) {
                val candidate = File(dir, "tests-shared/transcript")
                if (candidate.isDirectory) return candidate
                dir = dir.parentFile ?: error("tests-shared/transcript not found above $start")
            }
        }

        val fixtureRoot: File by lazy { locateFixtureRoot() }

        fun fixtureFiles(kind: String): List<File> =
            File(fixtureRoot, kind).listFiles { f -> f.extension == "json" }?.sorted().orEmpty()

        fun read(file: File) = BridgeJson.parseToJsonElement(file.readText()).obj!!
    }

    // ── History fixtures ─────────────────────────────────────────────────────

    @Test
    fun historyFixturesRenderTheCanonicalOutlines() {
        val files = fixtureFiles("history")
        assertTrue("no history fixtures found", files.isNotEmpty())
        for (file in files) {
            val fixture = read(file)
            val messages: List<HistoryMessage> =
                BridgeJson.decodeFromJsonElement(fixture["messages"]!!)
            val items = HistoryBuilder.build(messages)
            val expect = fixture["expect"].obj ?: error("${file.name}: no expect")

            expect["itemCount"].num?.toInt()?.let { want ->
                assertEquals("${file.name}: item count", want, items.size)
            }
            expect["items"].arr?.let { outline ->
                assertOutline(file.name, items, outline, exact = true)
            }
            expect["head"].arr?.let { outline ->
                assertTrue("${file.name}: fewer items than the head outline", items.size >= outline.size)
                assertOutline("${file.name} head", items.take(outline.size), outline, exact = true)
            }
            expect["tail"].arr?.let { outline ->
                assertTrue("${file.name}: fewer items than the tail outline", items.size >= outline.size)
                assertOutline("${file.name} tail", items.takeLast(outline.size), outline, exact = true)
            }
        }
    }

    private fun assertOutline(where: String, items: List<ChatItem>, outline: List<JsonElement>, exact: Boolean) {
        if (exact) assertEquals("$where: item count", outline.size, items.size)
        for ((i, wantElement) in outline.withIndex()) {
            val want = wantElement.obj!!
            val at = "$where item $i (${want["kind"].str})"
            val item = items.getOrNull(i) ?: error("$at: missing")
            when (want["kind"].str) {
                "user" -> {
                    val user = item.content as? ChatItem.Content.User ?: error("$at: ${item.content} is not a user item")
                    want["text"].str?.let { assertEquals("$at text", it, user.text) }
                    want["files"].arr?.let { files ->
                        assertEquals("$at files", files.mapNotNull { it.str }, user.files)
                    }
                    want["reactions"].arr?.let { reactions ->
                        assertEquals("$at reactions", reactions.mapNotNull { it.str }, user.reactions)
                    }
                    want["id"].str?.let { assertEquals("$at id", it, item.id) }
                }
                "assistant" -> {
                    val assistant = item.content as? ChatItem.Content.Assistant ?: error("$at: ${item.content} is not an assistant item")
                    want["text"].str?.let { assertEquals("$at text", it, assistant.text) }
                    want["id"].str?.let { assertEquals("$at id", it, item.id) }
                    // reactions on assistant items cannot be represented in the Android model — skipped by design.
                }
                "work" -> {
                    val work = (item.content as? ChatItem.Content.WorkItem)?.work
                        ?: error("$at: ${item.content} is not a work item")
                    want["label"].str?.let { assertEquals("$at label", it, work.label) }
                    want["live"].bool?.let { assertEquals("$at live", it, work.live) }
                    want["entries"].arr?.let { entries ->
                        assertEquals("$at entry count", entries.size, work.entries.size)
                        for ((e, entryElement) in entries.withIndex()) {
                            val wantEntry = entryElement.obj!!
                            val entry = work.entries[e]
                            val atEntry = "$at entry $e"
                            when (wantEntry["kind"].str) {
                                "reasoning" -> assertTrue("$atEntry: expected reasoning", entry.kind is Work.Entry.Kind.Reasoning)
                                "tool" -> {
                                    val kind = entry.kind as? Work.Entry.Kind.Tool ?: error("$atEntry: expected a tool")
                                    wantEntry["name"].str?.let { assertEquals("$atEntry name", it, kind.name) }
                                }
                            }
                            wantEntry["text"].str?.let { assertEquals("$atEntry text", it, entry.text) }
                            if (wantEntry.containsKey("result")) {
                                if (wantEntry["result"] is JsonNull) {
                                    assertTrue("$atEntry: expected no result, got '${entry.result}'", entry.result.isNullOrEmpty())
                                } else {
                                    assertEquals("$atEntry result", wantEntry["result"].str, entry.result)
                                }
                            }
                            wantEntry["done"].bool?.let { assertEquals("$atEntry done", it, entry.done) }
                            wantEntry["pending"].bool?.let { assertEquals("$atEntry pending", it, entry.pending) }
                        }
                    }
                }
                "activity" -> {
                    val content = (item.content as? ChatItem.Content.ActivityItem)?.content
                        ?: error("$at: ${item.content} is not an activity item")
                    want["id"].str?.let { assertEquals("$at id", it, item.id) }
                    want["status"].str?.let { assertEquals("$at status", it, content.status) }
                    want["html"].str?.let { assertEquals("$at html", it, content.html) }
                    want["initialHeight"].num?.let { assertEquals("$at initialHeight", it, content.initialHeight) }
                }
                "system" -> {
                    val system = item.content as? ChatItem.Content.SystemItem ?: error("$at: ${item.content} is not a system item")
                    want["id"].str?.let { assertEquals("$at id", it, item.id) }
                    want["summary"].str?.let { assertEquals("$at summary", it, system.summary) }
                    want["detail"].str?.let { assertEquals("$at detail", it, system.detail) }
                }
                else -> fail("$at: unknown outline kind")
            }
        }
    }

    // ── Scenario fixtures ────────────────────────────────────────────────────

    @Test
    fun scenarioFixturesDriveTheTranscript() {
        val files = fixtureFiles("scenarios")
        assertTrue("no scenario fixtures found", files.isNotEmpty())
        for (file in files) {
            val fixture = read(file)
            val seed = fixture["seed"].obj
            val seedItems = seed?.get("history")?.arr?.let { history ->
                HistoryBuilder.build(BridgeJson.decodeFromJsonElement(history))
            }.orEmpty()
            val transcript = Transcript(seedItems)
            val liveIds = mutableListOf<String>()
            for (text in seed?.get("liveUser").arr.orEmpty()) {
                liveIds.add(transcript.appendUser(text.str ?: ""))
            }

            var at = 5000.0
            for (eventElement in fixture["events"].arr.orEmpty()) {
                val event = RunEvent.parse(eventElement)
                transcript.apply(event, at)
                at += 1.0
            }

            val expect = expectations(fixture["expect"].obj!!, "android")
            expect["itemCount"].num?.toInt()?.let { want ->
                assertEquals("${file.name}: item count", want, transcript.items.size)
            }
            expect["reactions"].obj?.let { reactions ->
                for ((key, value) in reactions) {
                    val want = value.arr?.mapNotNull { it.str } ?: emptyList()
                    val id = if (key.startsWith("live:")) {
                        liveIds.getOrNull(key.removePrefix("live:").toInt()) ?: error("${file.name}: no live message for $key")
                    } else key
                    val item = transcript.items.firstOrNull { it.id == id }
                        ?: error("${file.name}: no item $id for reaction expectation")
                    val actual = (item.content as? ChatItem.Content.User)?.reactions ?: emptyList()
                    assertEquals("${file.name}: reactions on $key", want, actual)
                }
            }
            expect["system"].arr?.let { systems ->
                val actual = transcript.items.mapIndexedNotNull { index, item ->
                    (item.content as? ChatItem.Content.SystemItem)?.let { index to it }
                }
                assertEquals("${file.name}: system item count", systems.size, actual.size)
                for ((i, wantElement) in systems.withIndex()) {
                    if (i >= actual.size) break
                    val (position, content) = actual[i]
                    val want = wantElement.obj!!
                    want["summary"].str?.let { assertEquals("${file.name}: system $i summary", it, content.summary) }
                    want["detail"].str?.let { assertEquals("${file.name}: system $i detail", it, content.detail) }
                    want["beforeAssistant"].str?.let { id ->
                        val reply = transcript.items.indexOfFirst { it.id == id }
                        assertTrue("${file.name}: system $i must paint ahead of $id (at $position, reply at $reply)", reply >= 0 && position < reply)
                    }
                }
            }
            expect["assistant"].obj?.let { assistants ->
                for ((id, wantElement) in assistants) {
                    val want = wantElement.obj!!
                    val item = transcript.items.firstOrNull { it.id == id }
                        ?: error("${file.name}: no assistant item $id")
                    val assistant = item.content as? ChatItem.Content.Assistant
                        ?: error("${file.name}: $id is not an assistant item")
                    want["text"].str?.let { assertEquals("${file.name}: text of $id", it, assistant.text) }
                    want["streaming"].bool?.let { assertEquals("${file.name}: streaming of $id", it, assistant.streaming) }
                }
            }
        }
    }

    /** The expectations for one platform: per-key platform overrides replace the defaults. */
    private fun expectations(expect: JsonObject, platform: String): Map<String, JsonElement?> {
        val merged = mutableMapOf<String, JsonElement?>()
        for ((key, value) in expect) {
            if (key != "platforms") merged[key] = value
        }
        expect["platforms"].obj?.get(platform).obj?.let { overrides ->
            for ((key, value) in overrides) merged[key] = value
        }
        return merged
    }

    @Test
    fun everyReactionScenarioIsDrivenByTheWireEventShape() {
        // The proof case these fixtures exist for: row targeting must agree across platforms.
        // Guard the harness itself: every reaction scenario's events really are hermes.reaction customs.
        val files = fixtureFiles("scenarios").filter { it.name.startsWith("reaction-") }
        assertTrue("no reaction scenarios found", files.isNotEmpty())
        for (file in files) {
            val fixture = read(file)
            val events = fixture["events"].arr.orEmpty()
            assertTrue("${file.name}: has events", events.isNotEmpty())
            for (event in events) {
                assertEquals("${file.name} event type", "CUSTOM", event["type"].str)
                assertEquals("${file.name} event name", "hermes.reaction", event["name"].str)
                assertNotNull("${file.name}: event decodes", RunEvent.parse(event) as? RunEvent.Custom)
            }
        }
    }
}
