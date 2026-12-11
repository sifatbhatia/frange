package app.frange.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HistoryBuilderTests {
    private fun rows(json: String): List<HistoryMessage> =
        BridgeJson.decodeFromString(json)

    @Test
    fun attachmentRefsBecomeChipsAndLeaveMessageText() {
        val text = "Count the rows\n" +
            "@file:C:\\Users\\example\\uploads\\people.csv (12 tokens)\n" +
            "\n" +
            "--- Attached Context ---\n" +
            "@file:C:\\Users\\example\\uploads\\people.csv (12 tokens)"
        val (body, files) = HistoryBuilder.splitAttachmentRefs(text)
        assertEquals("Count the rows", body)
        assertEquals(listOf("people.csv"), files)

        val (imageBody, imageFiles) = HistoryBuilder.splitAttachmentRefs("what is this?\n[User attached image: photo.png]")
        assertEquals("what is this?", imageBody)
        assertEquals(listOf("photo.png"), imageFiles)
    }

    @Test
    fun mediaMarkdownLinesBecomeMediaNotBadgesOrText() {
        // What the bridge now embeds in user content: the body keeps what the user typed,
        // the media lines render as real media, nothing leaks into the dead-badge row.
        val split = HistoryBuilder.splitAttachmentRefs(
            "here you go\n" +
                "![photo.png](frange-media:abc123?n=photo.png&t=image%2Fpng&s=2056)\n" +
                "[report.pdf](frange-media:def456?n=report.pdf&t=application%2Fpdf&s=99)"
        )
        assertEquals("here you go", split.body)
        assertEquals(emptyList<String>(), split.files)
        assertEquals(2, split.media.size)
        assertEquals("photo.png", split.media[0].name)
        assertEquals("image/png", split.media[0].mime)
        assertEquals("report.pdf", split.media[1].name)
        assertEquals("application/pdf", split.media[1].mime)
    }

    @Test
    fun bareHistoricalMediaRefsStillRender() {
        // Historical rows carry `frange-media:<id>` with no params: the label restores the file.
        val split = HistoryBuilder.splitAttachmentRefs("scan\n![scan.webp](frange-media:deadbeef99)")
        assertEquals("scan", split.body)
        assertEquals(1, split.media.size)
        assertEquals("scan.webp", split.media[0].name)
        assertEquals("image/webp", split.media[0].mime)
    }

    @Test
    fun deadAttachmentFallbacksStayBadges() {
        // The bridge's fallback when the file no longer exists on the PC — an honest dead badge.
        val split = HistoryBuilder.splitAttachmentRefs("old stuff\n[User attached image: gone.png]\n[User attached file: missing.zip]")
        assertEquals("old stuff", split.body)
        assertEquals(listOf("gone.png", "missing.zip"), split.files)
        assertEquals(emptyList<MediaRef>(), split.media)
    }

    @Test
    fun mediaMixedWithLegacyRefsAndDuplicates() {
        val split = HistoryBuilder.splitAttachmentRefs(
            "look\n" +
                "![a.png](frange-media:aaa?n=a.png&t=image%2Fpng)\n" +
                "![a.png](frange-media:aaa?n=a.png&t=image%2Fpng)\n" +
                "@file:C:\\Users\\example\\uploads\\people.csv"
        )
        assertEquals("look", split.body)
        assertEquals(listOf("people.csv"), split.files)
        assertEquals(1, split.media.size)
    }

    @Test
    fun userHistoryItemCarriesMedia() {
        val items = HistoryBuilder.build(rows(
            """[{"role":"user","content":"check this\n![shot.png](frange-media:abc?n=shot.png&t=image%2Fpng&s=10)"}]"""
        ))
        val user = items.single().content as ChatItem.Content.User
        assertEquals("check this", user.text)
        assertEquals(1, user.media.size)
        assertEquals("shot.png", user.media[0].name)
        assertEquals(emptyList<String>(), user.files)
    }

    @Test
    fun companionNoteAndUnknownRowsNeverShow() {
        val items = HistoryBuilder.build(rows("""[{},{"role":"user","content":"hey\n\n[Companion app] Private environment info."}]"""))
        assertEquals(listOf(ChatItem.Content.User("hey", emptyList())), items.map { it.content })
        assertEquals(0, HistoryBuilder.build(rows("""[{"role":"assistant","content":[]},{}]""")).size)
    }

    @Test
    fun thoughtsAndToolsFoldBeforeReply() {
        val items = HistoryBuilder.build(
            rows(
                """[
                  {"role":"user","content":"ping it","ts":100},
                  {"role":"reasoning","content":"I should run ping","ts":101},
                  {"role":"assistant","toolCalls":[{"id":"t1","function":{"name":"hermes_terminal","arguments":"{}"}}],"ts":102},
                  {"role":"tool","toolCallId":"t1","content":"ok","ts":104},
                  {"role":"assistant","content":"Average is 0 ms","ts":106}
                ]"""
            )
        )
        assertEquals(3, items.size)
        assertEquals(ChatItem.Content.User("ping it", emptyList()), items[0].content)
        val work = (items[1].content as? ChatItem.Content.WorkItem)?.work
            ?: error("Expected work")
        assertEquals(2, work.entries.size)
        assertEquals(Work.Entry.Kind.Tool("terminal"), work.entries[1].kind)
        assertEquals("ok", work.entries[1].result)
        assertEquals(false, work.live)
        assertEquals("Worked for 5 seconds", work.label)
        assertEquals(ChatItem.Content.Assistant("Average is 0 ms", false), items[2].content)
    }

    @Test
    fun untimedHistoryAndItemLimit() {
        val messages = rows("""[{"role":"user","content":"x"},{"role":"reasoning","content":"thinking"},{"role":"assistant","id":"reply","content":"y"}]""")
        val items = HistoryBuilder.build(messages)
        val work = (items[1].content as? ChatItem.Content.WorkItem)?.work
            ?: error("Expected work")
        assertEquals("Thought", work.label)
        assertEquals(listOf("reply"), HistoryBuilder.build(messages, limit = 1).map { it.id })
        assertEquals(0, HistoryBuilder.build(messages, limit = 0).size)
    }
}

class HelperTests {
    @Test
    fun modelNamesAreReadable() {
        assertEquals("DeepSeek V4.1 Flash", ModelNames.pretty("deepseek-v4.1-flash-1017"))
        assertEquals("Qwen3.7 Max", ModelNames.pretty("qwen3.7-max"))
        assertEquals("Some Model", ModelNames.pretty("vendor/some-model-0902"))
        assertEquals("Model", ModelNames.pretty(null))
    }

    @Test
    fun modelLabelsTellLookalikesApart() {
        val labels = ModelNames.labels(listOf("deepseek-v4-flash", "deepseek-v4-flash-0731", "qwen3.7-max"), emptyMap())
        assertEquals("DeepSeek V4 Flash · deepseek-v4-flash", labels["deepseek-v4-flash"])
        assertEquals("DeepSeek V4 Flash · deepseek-v4-flash-0731", labels["deepseek-v4-flash-0731"])
        assertEquals("Qwen3.7 Max", labels["qwen3.7-max"])
    }

    @Test
    fun pairingAddressesAndLinks() {
        assertEquals("http://localhost:8787", Pairing.normalizeBaseURL("localhost"))
        assertEquals("http://192.168.1.5:9000", Pairing.normalizeBaseURL("192.168.1.5:9000"))
        assertEquals("https://bridge.example.com:8787", Pairing.normalizeBaseURL("https://bridge.example.com"))
        assertNull(Pairing.normalizeBaseURL("  "))
        assertNull(Pairing.normalizeBaseURL("ftp://bridge.example.com"))
        val qr = Pairing.parse("hermescompanion://pair?host=localhost%3A8787&token=test%2Btoken")
        val web = Pairing.parse("http://localhost:8787/#pair=test%2Btoken")
        assertEquals("http://localhost:8787", qr?.baseURL)
        assertEquals("test+token", qr?.token)
        assertEquals(qr, web)
        assertNull(Pairing.parse("hermescompanion://pair?host=localhost"))
        assertNull(Pairing.parse("http://localhost:8787/#pair="))
    }

    @Test
    fun durationsAreReadable() {
        assertEquals("1 second", Work.formatDuration(1))
        assertEquals("45 seconds", Work.formatDuration(45))
        assertEquals("1 minute", Work.formatDuration(60))
        assertEquals("1 minute 15 s", Work.formatDuration(75))
    }

    @Test
    fun markdownBlocksAndStreamingFence() {
        val markdown = listOf(
            "## Heading ##", "One paragraph", "on two lines", ">", "> quote", "",
            "- first", "  more", "- second", "4. numbered", "", "| A | B |",
            "| -- | :--: |", "| a | b |", "---", "~~~swift", "let x = 1"
        ).joinToString("\r\n")
        assertEquals(
            listOf(
                MarkdownBlock.Heading(2, "Heading"),
                MarkdownBlock.Paragraph("One paragraph\non two lines"),
                MarkdownBlock.Quote("\nquote"),
                MarkdownBlock.UnorderedList(listOf("first\nmore", "second")),
                MarkdownBlock.OrderedList(4, listOf("numbered")),
                MarkdownBlock.Table(listOf("A", "B"), listOf(listOf("a", "b"))),
                MarkdownBlock.Rule,
                MarkdownBlock.Code("swift", "let x = 1", closed = false),
            ),
            Markdown.parse(markdown)
        )
        assertEquals(emptyList<MarkdownBlock>(), Markdown.parse("  \n"))
        assertEquals(
            listOf(MarkdownBlock.Code("", ""), MarkdownBlock.Paragraph("after")),
            Markdown.parse("~~~\n~~~\nafter")
        )
        assertEquals(listOf(MarkdownBlock.Quote("")), Markdown.parse(">"))
    }

    @Test
    fun codeFenceTracksClosed() {
        assertEquals(
            listOf(MarkdownBlock.Code("html", "<p>x</p>", closed = true)),
            Markdown.parse("```html\n<p>x</p>\n```"),
        )
        assertEquals(
            listOf(MarkdownBlock.Code("html", "<p>x</p>\n<p>y", closed = false)),
            Markdown.parse("```html\n<p>x</p>\n<p>y"),
        )
        assertEquals(
            listOf(MarkdownBlock.Code("", "a", closed = false)),
            Markdown.parse("~~~\na"),
        )
    }
}
