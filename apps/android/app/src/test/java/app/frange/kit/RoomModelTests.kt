package app.frange.kit

import app.frange.store.RoomApproval
import kotlinx.serialization.json.JsonElement
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Room wire-model tests. The list and open fixtures are byte-for-byte responses captured
 * read-only from the live bridge's pre-existing "thorns & theory" room.
 */
class RoomModelTests {
    private fun resource(name: String): String {
        val loader = javaClass.classLoader ?: error("no test classloader")
        return requireNotNull(loader.getResource(name)) { "missing test resource $name" }.readText()
    }

    @Test
    fun liveRoomsListDecodesRosterStateAndCapabilities() {
        val response = BridgeJson.decodeFromString<RoomListResponse>(resource("rooms-list-live.json"))

        assertEquals(true, response.available)
        assertEquals(true, response.driver)
        assertTrue(response.seatableProfiles.orEmpty().contains("coach"))
        assertTrue(response.methods.orEmpty().contains("groups.approve"))
        assertEquals(500, response.maxLogLimit)
        assertNull(response.nextOffset)

        val room = response.rooms.orEmpty().single()
        assertEquals("thorns & theory", room.name)
        assertEquals("815e2e03-8b39-4836-8795-76db369953bf", room.stableId)
        assertEquals(6, room.members?.size)
        assertEquals("idle", room.state)
        assertEquals(9L, room.latestSeq)
        assertEquals(false, room.driver?.working)
        assertEquals(false, room.driver?.blocked)
        assertEquals(1, room.driver?.counts?.get("cancelled"))
        assertEquals(3, room.driver?.counts?.get("settled"))

        val first = room.members.orEmpty().first()
        assertEquals("lumiere2", first.memberId)
        assertEquals("lumiere2", first.handle)
        assertEquals("Lumière · Thorns & Theory", first.displayName)
        assertEquals(3, first.colorIndex)
        assertEquals("local", first.target?.get("kind")?.str)
        assertTrue(room.members.orEmpty().all { it.colorIndex in 0..7 })
    }

    @Test
    fun liveRoomOpenDecodesProjectedRowsAndPaging() {
        val response = BridgeJson.decodeFromString<RoomOpenResponse>(resource("room-open-live.json"))

        assertEquals(true, response.changeEvents)
        assertEquals("everyone", response.context?.routing)
        assertEquals(3, response.driver?.maxRounds)
        assertEquals(5, response.driver?.maxContinues)
        assertEquals(500, response.capabilities?.maxLogLimit)
        assertEquals(6, response.room?.members?.size)
        assertTrue(response.presence.orEmpty().isEmpty())
        assertTrue(response.pendingActions.orEmpty().isEmpty())

        val rows = response.rows.orEmpty()
        assertEquals(listOf("r1", "r2", "r5", "r6", "r8", "r9"), rows.map { it.id })
        assertEquals("user", rows[0].role)
        assertEquals("hi!", rows[0].content)
        assertEquals("message.user", rows[0].kind)
        assertEquals(1L, rows[0].seq)

        assertEquals("assistant", rows[1].role)
        assertEquals("lumiere2", rows[1].speaker?.memberId)
        assertEquals("Lumière · Thorns & Theory", rows[1].speaker?.displayName)
        assertEquals(0, rows[1].roundIndex)
        assertEquals(0, rows[1].memberIndex)
        assertTrue(rows[1].taskId.orEmpty().startsWith("dtask:"))

        val stop = rows.first { it.id == "r8" }
        assertEquals("system", stop.role)
        assertEquals("room", stop.tone)
        assertEquals("Stop requested", stop.summary)
        assertTrue(stop.detail.orEmpty().contains("cancel_id"))

        val cancelled = rows.first { it.id == "r9" }
        assertEquals("turn.cancelled", cancelled.kind)
        assertEquals("strategist", cancelled.speaker?.memberId)
        assertEquals("strategist was cancelled", cancelled.summary)

        val paging = response.paging
        assertNotNull(paging)
        assertEquals("latest", paging?.mode)
        assertEquals(9L, paging?.cursor)
        assertEquals(1L, paging?.oldestSeq)
        assertEquals(9L, paging?.newestSeq)
        assertEquals(false, paging?.hasMore)
        assertEquals(false, paging?.hasOlder)
        assertEquals(false, paging?.hasNewer)
        assertEquals(100, paging?.limit)
    }

    @Test
    fun liveStatusOnlyOpenKeepsPresenceAndPagingButNoRows() {
        val response = BridgeJson.decodeFromString<RoomOpenResponse>(resource("room-open-status-live.json"))

        assertTrue(response.rows.orEmpty().isEmpty())
        assertTrue(response.presence.orEmpty().isEmpty())
        assertTrue(response.pendingActions.orEmpty().isEmpty())
        assertEquals("idle", response.room?.state)
        assertEquals(false, response.driver?.working)
        assertEquals(9L, response.paging?.latestSeq)
        assertNull(response.paging?.oldestSeq)
        assertNull(response.paging?.newestSeq)
        assertEquals(false, response.paging?.hasMore)
    }

    @Test
    fun liveBackwardPageDecodesOlderCursorSemantics() {
        val response = BridgeJson.decodeFromString<RoomOpenResponse>(resource("room-open-backward-live.json"))
        val paging = response.paging

        assertEquals("backward", paging?.mode)
        assertEquals(9L, paging?.cursor) // the head cursor stays the room head on scrollback reads
        assertEquals(3L, paging?.oldestSeq)
        assertEquals(5L, paging?.newestSeq)
        assertEquals(true, paging?.hasMore)
        assertEquals(true, paging?.hasOlder)
        assertEquals(true, paging?.hasNewer)

        // seq 3 and 4 are turn bookkeeping projected away; seq 5 is the one visible row.
        assertEquals(listOf("r5"), response.rows.orEmpty().map { it.id })
        assertEquals("just created this group, what's up everyone?", response.rows?.first()?.content)
    }

    @Test
    fun projectedApprovalRowParsesIntoRoomControlArguments() {
        val arguments = """
            {"description":"producer wants to use the browser","command":"browser open","canonical":true,"room":true,"room_id":"room-1","promptId":"req-9","request_id":"req-9","member_id":"producer","task_id":"dtask:abc","execution_generation":4,"choices":["once","deny"]}
        """.trimIndent()
        val row = BridgeJson.decodeFromString<RoomTranscriptRow>(
            """
            {
              "id":"approval-room-1-req-9",
              "role":"assistant",
              "speaker":{"memberId":"producer","profile":"producer","handle":"producer","displayName":"producer","colorIndex":0},
              "taskId":"dtask:abc",
              "toolCalls":[{"id":"room-approval-req-9","type":"function","function":{"name":"hermes_prompt_approval","arguments":${BridgeJson.encodeToString(JsonElement.serializer(), jsonString(arguments))}}}]
            }
            """.trimIndent(),
        )

        val approval = RoomApproval.parse(row)
        assertNotNull(approval)
        approval!!
        assertEquals("producer", approval.memberId)
        assertEquals("dtask:abc", approval.taskId)
        assertEquals("req-9", approval.requestId)
        assertEquals(4, approval.generation)
        assertEquals("producer wants to use the browser", approval.prompt.question)
        assertEquals("browser open", approval.prompt.detail)
        assertEquals(listOf("once", "deny"), approval.prompt.choices.map { it.value })
    }

    @Test
    fun roomPresenceAndNotAdmittedShapesDecode() {
        val presence = BridgeJson.decodeFromString<RoomPresenceEntry>(
            """
            {"memberId":"coach","status":"running","threadId":"room-1","roundIndex":1,"startedAt":1795745800.5,"tool":"browser","progressAt":1795745810.25,"speaker":{"memberId":"coach","profile":"coach","handle":"coach","displayName":"coach","colorIndex":2},"label":"coach · running · browser"}
            """.trimIndent(),
        )
        assertEquals("coach", presence.memberId)
        assertEquals("running", presence.status)
        assertEquals(1, presence.roundIndex)
        assertEquals("browser", presence.tool)
        assertEquals("coach · running · browser", presence.label)
        assertEquals(2, presence.speaker?.colorIndex)

        val refusal = BridgeJson.decodeFromString<RoomErrorResponse>(
            """
            {"error":"Unknown room member: nobody","admitted":false,"reason":"unknown_mention","text":"hi @nobody","eventId":"4f5933d0-82a1-46cf-ae32-dd9f6245dfc7"}
            """.trimIndent(),
        )
        assertEquals(false, refusal.admitted)
        assertEquals("unknown_mention", refusal.reason)
        assertEquals("hi @nobody", refusal.text)
        assertEquals("4f5933d0-82a1-46cf-ae32-dd9f6245dfc7", refusal.eventId)
    }

    @Test
    fun everyRoomResponseAllowsMissingFields() {
        val empty = "{}"
        BridgeJson.decodeFromString<RoomErrorResponse>(empty)
        BridgeJson.decodeFromString<RoomListResponse>(empty)
        BridgeJson.decodeFromString<RoomOpenResponse>(empty)
        BridgeJson.decodeFromString<RoomCreateResponse>(empty)
        BridgeJson.decodeFromString<RoomSendResponse>(empty)
        BridgeJson.decodeFromString<RoomControlResponse>(empty)
        BridgeJson.decodeFromString<RoomMembersResponse>(empty)
        BridgeJson.decodeFromString<RoomRenameResponse>(empty)
        BridgeJson.decodeFromString<RoomContextResponse>(empty)
        BridgeJson.decodeFromString<RoomDisbandResponse>(empty)
        BridgeJson.decodeFromString<RoomChangeEvent>(empty)
        assertNull(BridgeJson.decodeFromString<RoomSummary>(empty).roomId)
        assertFalse(BridgeJson.decodeFromString<RoomTranscriptRow>(empty).toolCalls.orEmpty().isNotEmpty())
    }
}
