package app.frange.kit

import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.decodeFromJsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.fail
import org.junit.Test

class ProtocolTests {
    @Test
    fun partialAndUnknownBridgeResponseFields() {
        val page = BridgeJson.decodeFromString<SessionsResponse>(
            """{"next_cursor":"more","unknown":true,"sessions":[{"id":"one","last_active_at":42.5},{}]}"""
        )
        assertEquals("more", page.nextCursor)
        assertEquals(42.5, page.sessions?.first()?.lastActiveAt)
        assertNull(page.sessions?.last()?.title)

        val open = BridgeJson.decodeFromString<OpenThreadResponse>(
            """{"messages":[{},{"content":[{"future":true}]}],"info":{"model":"test"},"agent":{"name":"Agent"}}"""
        )
        assertEquals(2, open.messages?.size)
        assertEquals(true, open.messages?.last()?.content?.arr?.first()?.get("future")?.bool)
        assertEquals("test", open.info?.get("model")?.str)
        assertNull(open.agent?.id)
        assertNull(open.running)

        val model = BridgeJson.decodeFromString<RPCResponse<ModelOptionsResponse>>(
            """{"result":{"providers":[{"slug":"test","is_current":true}]}}"""
        )
        assertEquals(true, model.result?.providers?.first()?.isCurrent)
        val error = BridgeJson.decodeFromString<BridgeErrorResponse>("""{"error":"unauthorized"}""")
        assertEquals("unauthorized", error.error)
        val prompt = BridgeJson.decodeFromString<PromptResponse>("""{"status":"already_resolved","prompt_id":"p1"}""")
        assertEquals("p1", prompt.promptId)
    }

    @Test
    fun everyResponseAllowsMissingFields() {
        val empty = "{}"
        BridgeJson.decodeFromString<BridgeErrorResponse>(empty)
        BridgeJson.decodeFromString<HealthResponse>(empty)
        BridgeJson.decodeFromString<SessionsResponse>(empty)
        BridgeJson.decodeFromString<OpenThreadResponse>(empty)
        BridgeJson.decodeFromString<SteerResponse>(empty)
        BridgeJson.decodeFromString<OKResponse>(empty)
        BridgeJson.decodeFromString<PromptResponse>(empty)
        BridgeJson.decodeFromString<ModelOptionsResponse>(empty)
        BridgeJson.decodeFromString<ModelChangeResponse>(empty)
        BridgeJson.decodeFromString<UploadResponse>(empty)
        BridgeJson.decodeFromString<BotsResponse>(empty)
        BridgeJson.decodeFromString<RPCResponse<JsonElement>>(empty)
        BridgeJson.decodeFromString<AgentsResponse>(empty)
        BridgeJson.decodeFromString<AgentThreadsResponse>(empty)
        BridgeJson.decodeFromString<AgentThread>(empty)
        BridgeJson.decodeFromString<ThreadsResponse>(empty)
    }

    @Test
    fun sseFramesSpanByteChunksAndUseOnlyDataFields() {
        val parser = SSEParser()
        assertEquals(
            0,
            parser.feed(": keepalive\r\n\r\nid: 1\r\ndata: {\"type\":\r\ndata: \"RUN_STARTED\"}\r\n".toByteArray()).size
        )
        assertEquals(0, parser.feed(ByteArray(0)).size)
        val frames = parser.feed("\r\ndata:{\"type\":\"RUN_ERROR\",\"message\":\"Échec\"}\n\n".toByteArray())
        assertEquals(
            listOf(RunEvent.RunStarted, RunEvent.RunError("Échec")),
            frames.mapNotNull { RunEvent.decode(it) }
        )
    }

    @Test
    fun sseLinesIgnoreEmptyAndDoNotHideMalformedJSON() {
        val parser = SSEParser()
        assertNull(parser.feed(""))
        assertNull(parser.feed("event: message"))
        assertNull(parser.feed("data: not json\r"))
        val frame = parser.feed("\r") ?: error("Expected a frame")
        assertNull(RunEvent.decode(frame))
    }

    @Test
    fun sseSplitInsideMultibyteCharacters() {
        val parser = SSEParser()
        val payload = "data: {\"type\":\"TEXT_MESSAGE_CONTENT\",\"messageId\":\"m\",\"delta\":\"héllo\"}\n\n"
            .toByteArray(Charsets.UTF_8)
        val frames = mutableListOf<ByteArray>()
        for (b in payload) parser.feed(b)?.let { frames.add(it) }
        assertEquals(1, frames.size)
        assertEquals(
            RunEvent.TextDelta("m", "héllo"),
            RunEvent.decode(frames[0])
        )
    }

    @Test
    fun sseBareLfAndMultipleDataLines() {
        val parser = SSEParser()
        val frames = parser.feed("data: one\ndata: two\n\ndata: three\n\n".toByteArray())
        assertEquals(2, frames.size)
        assertEquals("one\ntwo", String(frames[0], Charsets.UTF_8))
        assertEquals("three", String(frames[1], Charsets.UTF_8))
    }

    @Test
    fun runEventDefaultsAndUnknownCases() {
        fun event(json: String): RunEvent =
            RunEvent.parse(BridgeJson.parseToJsonElement(json))
        assertEquals(RunEvent.Unknown, event("""{"type":"FUTURE"}"""))
        assertEquals(RunEvent.Unknown, event("""{"type":"STEP_FINISHED"}"""))
        assertEquals(RunEvent.Unknown, event("""{"type":"TOOL_CALL_ARGS"}"""))
        assertEquals(RunEvent.Unknown, event("{}"))
        assertEquals(RunEvent.RunError("The run failed."), event("""{"type":"RUN_ERROR"}"""))
        assertEquals(
            RunEvent.TextDelta("m0", "hi"),
            event("""{"type":"TEXT_MESSAGE_CONTENT","messageId":"m0","delta":"hi"}""")
        )
    }
}
