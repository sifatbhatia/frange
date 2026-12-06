package app.frange.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

class TranscriptTests {
    @Test
    fun textAndToolsKeepTheirSegmentOrder() {
        val start = 100.0
        val transcript = Transcript()
        transcript.appendUser("Do the work")
        transcript.beginRun(start)
        assertTrue(transcript.isRunning)
        assertEquals(2, transcript.items.size)
        for (event in listOf(
            RunEvent.RunStarted, RunEvent.TextStart("m0"), RunEvent.TextDelta("m0", "First"),
            RunEvent.TextEnd("m0"), RunEvent.ReasoningDelta("Checking"), RunEvent.ReasoningEnd,
            RunEvent.ToolStart("t0-call", "hermes_web_search"), RunEvent.ToolArgs("t0-call", "{}"),
            RunEvent.ToolEnd("t0-call")
        )) {
            transcript.apply(event, start + 1)
        }
        transcript.apply(RunEvent.TextStart("m1"), start + 5)
        transcript.apply(RunEvent.ToolResult("t0-call", "found"), start + 6)
        transcript.apply(RunEvent.TextDelta("m1", "Second"), start + 6)
        transcript.apply(RunEvent.RunFinished, start + 7)

        assertTrue(transcript.heardReply)
        assertFalse(transcript.isRunning)
        assertEquals(4, transcript.items.size)
        assertEquals("m0", transcript.items[1].id)
        assertEquals(ChatItem.Content.Assistant("First", false), transcript.items[1].content)
        val work = (transcript.items[2].content as? ChatItem.Content.WorkItem)?.work
            ?: error("Expected work between segments")
        assertEquals("Worked for 4 seconds", work.label)
        assertEquals(listOf("Checking", "{}"), work.entries.map { it.text })
        assertEquals(Work.Entry.Kind.Tool("web_search"), work.entries[1].kind)
        assertEquals("found", work.entries[1].result)
        assertTrue(work.entries[1].done)
        assertEquals("m1", transcript.items[3].id)
        assertEquals(ChatItem.Content.Assistant("Second", false), transcript.items[3].content)
    }

    @Test
    fun reasoningGoesBeforeEmptyAssistantAndStopsOnFirstText() {
        val transcript = Transcript()
        val now = 100.0
        transcript.apply(RunEvent.TextStart("m0"), now)
        transcript.apply(RunEvent.ReasoningStart, now)
        transcript.apply(RunEvent.ReasoningDelta("Thought"), now)
        assertFalse(transcript.heardReply)
        transcript.apply(RunEvent.TextDelta("m0", "Answer"), now + 2)
        val work = (transcript.items.firstOrNull()?.content as? ChatItem.Content.WorkItem)?.work
            ?: error("Expected reasoning first")
        assertEquals("Thought for 2 seconds", work.label)
        assertTrue(transcript.heardReply)
        assertEquals(ChatItem.Content.Assistant("Answer", true), transcript.items.last().content)
    }

    @Test
    fun removingAnOptimisticSteerPreservesTheRestOfTheRun() {
        val transcript = Transcript()
        val now = 100.0
        val original = transcript.appendUser("First")
        transcript.beginRun(now)
        val steer = transcript.appendUser("Follow-up")
        transcript.apply(RunEvent.TextStart("reply"), now)
        transcript.removeUser(steer)
        transcript.removeUser("reply")
        transcript.removeUser("unknown")
        transcript.apply(RunEvent.TextDelta("reply", "Still streaming"), now)
        assertEquals(listOf(original, "reply"), transcript.items.map { it.id })
        assertEquals(
            ChatItem.Content.Assistant("Still streaming", true),
            transcript.items.last().content
        )
    }

    @Test
    fun approvalAndClarifyOpenAndSettle() {
        val transcript = Transcript()
        val now = 100.0
        transcript.apply(RunEvent.ToolStart("a", "hermes_prompt_approval"), now)
        transcript.apply(RunEvent.ToolArgs("a", """{"promptId":"approval","description":"Confirm action","""), now)
        transcript.apply(RunEvent.ToolArgs("a", """"path":"file","execution_generation":4,"choices":["deny","once"]}"""), now)
        transcript.apply(RunEvent.ToolEnd("a"), now)
        val approval = (transcript.items.firstOrNull()?.content as? ChatItem.Content.PromptItem)?.prompt
            ?: error("Expected approval")
        assertTrue(approval.isOpen)
        assertEquals(Prompt.Kind.Approval, approval.kind)
        assertEquals("Confirm action", approval.question)
        assertEquals("file", approval.detail)
        assertEquals(4, approval.generation)
        assertEquals(listOf("once", "deny"), approval.choices.map { it.value })

        transcript.apply(RunEvent.ToolStart("c", "hermes_prompt_clarify"), now)
        transcript.apply(RunEvent.ToolArgs("c", """{"prompt_id":"clarify","question":"Which?","questions":[{"choices":["this","that"]}]}"""), now)
        transcript.apply(RunEvent.ToolEnd("c"), now)
        val clarify = (transcript.items.lastOrNull()?.content as? ChatItem.Content.PromptItem)?.prompt
            ?: error("Expected clarify")
        assertEquals(Prompt.Kind.Clarify, clarify.kind)
        assertEquals(listOf("this", "that"), clarify.choices.map { it.label })

        transcript.apply(
            RunEvent.Custom("hermes.request.settled", jsonObject("promptId" to jsonString("approval"))),
            now
        )
        val settled = (transcript.items.firstOrNull()?.content as? ChatItem.Content.PromptItem)?.prompt
            ?: error("Expected settled approval")
        assertFalse(settled.isOpen)
        assertEquals("handled on another device", settled.answer)
        assertEquals(ChatItem.Content.PromptItem(clarify), transcript.items.last().content)
    }

    @Test
    fun emptyRunAndMalformedPromptDoNotLeaveWorkOrPrompt() {
        val transcript = Transcript()
        val now = 100.0
        transcript.beginRun(now)
        transcript.apply(RunEvent.ToolStart("a", "hermes_prompt_approval"), now)
        transcript.apply(RunEvent.ToolArgs("a", "{"), now)
        transcript.apply(RunEvent.ToolEnd("a"), now)
        transcript.apply(RunEvent.RunFinished, now)
        assertTrue(transcript.items.isEmpty())
        assertFalse(transcript.heardReply)
        assertFalse(transcript.isRunning)
    }

    @Test
    fun runErrorAndActivityReplacement() {
        val now = 100.0
        val transcript = Transcript()
        for (html in listOf("a", "b")) {
            val json = """{"type":"ACTIVITY_SNAPSHOT","messageId":"card","activityType":"open-generative-ui","content":{"html":"$html"}}"""
            transcript.apply(RunEvent.decode(json.toByteArray())!!, now)
        }
        transcript.beginRun(now)
        transcript.apply(RunEvent.RunError("offline"), now)
        assertFalse(transcript.isRunning)
        assertEquals(2, transcript.items.size)
        val card = (transcript.items.firstOrNull()?.content as? ChatItem.Content.ActivityItem)?.content
            ?: error("Expected card")
        assertEquals("b", card.html)
        assertEquals(ChatItem.Content.Note("offline", true), transcript.items.last().content)
    }
}

class ReactionTests {
    private fun reactionEvent(rowId: Long?, role: String = "user", emojis: List<String> = listOf("👍")): RunEvent.Custom {
        val fields = mutableListOf(
            "role" to jsonString(role),
            "reactions" to jsonArrayOf(emojis.map { jsonObject("emoji" to jsonString(it), "author" to jsonString("agent")) })
        )
        if (rowId != null) fields.add("rowId" to jsonNumber(rowId))
        return RunEvent.Custom("hermes.reaction", jsonObject(*fields.toTypedArray()))
    }

    private fun userReactions(transcript: Transcript, id: String): List<String> =
        ((transcript.items.firstOrNull { it.id == id }?.content) as? ChatItem.Content.User)?.reactions
            ?: error("No user message $id")

    @Test
    fun exactRowIdPaintsTheMatchingHistoryMessage() {
        val older = ChatItem(id = "h-100", content = ChatItem.Content.User("old question", emptyList()))
        val newer = ChatItem(id = "h-105", content = ChatItem.Content.User("new question", emptyList()))
        val transcript = Transcript(listOf(older, newer))
        transcript.apply(reactionEvent(rowId = 100), 100.0)
        assertEquals(listOf("👍"), userReactions(transcript, "h-100"))
        assertEquals(emptyList<String>(), userReactions(transcript, "h-105"))
    }

    @Test
    fun liveTurnTargetFallsBackToLatestUserMessage() {
        // The reply to the message you just sent is a row newer than anything history loaded.
        val history = ChatItem(id = "h-100", content = ChatItem.Content.User("earlier", emptyList()))
        val transcript = Transcript(listOf(history))
        val liveId = transcript.appendUser("just sent")
        transcript.apply(reactionEvent(rowId = 130), 100.0)
        assertEquals(listOf("👍"), userReactions(transcript, liveId))
        assertEquals(emptyList<String>(), userReactions(transcript, "h-100"))
    }

    @Test
    fun missingRowIdFallsBackLikeBefore() {
        val transcript = Transcript()
        val liveId = transcript.appendUser("hello")
        transcript.apply(reactionEvent(rowId = null), 100.0)
        assertEquals(listOf("👍"), userReactions(transcript, liveId))
    }

    @Test
    fun storedRowOutsideTheWindowPaintsNothing() {
        // Row 90 is inside the loaded range (max is 100) but not in view: the target scrolled
        // out of the window. Painting the latest message instead would decorate a stranger.
        val newer = ChatItem(id = "h-100", content = ChatItem.Content.User("visible", emptyList()))
        val transcript = Transcript(listOf(newer))
        transcript.apply(reactionEvent(rowId = 90), 100.0)
        assertEquals(emptyList<String>(), userReactions(transcript, "h-100"))
    }

    @Test
    fun emptyReactionsRetract() {
        val target = ChatItem(id = "h-100", content = ChatItem.Content.User("visible", emptyList(), reactions = listOf("👍")))
        val transcript = Transcript(listOf(target))
        transcript.apply(reactionEvent(rowId = 100, emojis = emptyList()), 100.0)
        assertEquals(emptyList<String>(), userReactions(transcript, "h-100"))
    }

    @Test
    fun assistantRoleFallbackDoesNotTouchUserMessages() {
        val user = ChatItem(id = "h-100", content = ChatItem.Content.User("visible", emptyList()))
        val transcript = Transcript(listOf(user))
        transcript.appendUser("just sent")
        transcript.apply(reactionEvent(rowId = null, role = "assistant"), 100.0)
        // No assistant item exists, so nothing paints — least of all the user message.
        assertTrue(transcript.items.none { (it.content as? ChatItem.Content.User)?.reactions?.isNotEmpty() == true })
    }
}
