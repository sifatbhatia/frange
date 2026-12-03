package app.frange.kit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class MediaRefTest {
    private val url = "frange-media:abcDEF123_-xyz7890qrst?n=chart.png&t=image%2Fpng&s=2056"

    @Test
    fun parsesIdNameMimeSize() {
        val ref = MediaRef.parse(url)
        assertNotNull(ref)
        assertEquals("abcDEF123_-xyz7890qrst", ref!!.id)
        assertEquals("chart.png", ref.name)
        assertEquals("image/png", ref.mime)
        assertEquals(2056L, ref.size)
        assertTrue(ref.isImage)
        assertFalse(ref.isAudio)
    }

    @Test
    fun decodesPercentInParams() {
        val ref = MediaRef.parse("frange-media:id42?n=my%20report.pdf&t=application%2Fpdf&s=69")!!
        assertEquals("my report.pdf", ref.name)
        assertEquals("application/pdf", ref.mime)
        assertFalse(ref.isImage)
    }

    @Test
    fun rejectsOtherSchemesAndEmptyId() {
        assertNull(MediaRef.parse("https://x/y.png"))
        assertNull(MediaRef.parse("frange-media:?n=x"))
        assertNull(MediaRef.parse("frange-media:"))
    }

    @Test
    fun missingParamsDefault() {
        val ref = MediaRef.parse("frange-media:onlyid")!!
        assertEquals("onlyid", ref.name)
        assertEquals("application/octet-stream", ref.mime)
        assertEquals(-1, ref.size)
    }

    @Test
    fun tagLineMatchesEmbedAndLink() {
        val (name, ref, embed) = MediaRef.tagLine("![chart.png]($url)")!!
        assertEquals("chart.png", name)
        assertEquals("abcDEF123_-xyz7890qrst", ref.id)
        assertTrue(embed)

        val link = MediaRef.tagLine("[report.pdf](frange-media:x1?t=application%2Fpdf)")!!
        assertFalse(link.third)
    }

    @Test
    fun tagLineRejectsMixedText() {
        assertNull(MediaRef.tagLine("see ![x]($url) here"))
        assertNull(MediaRef.tagLine("plain text"))
        assertNull(MediaRef.tagLine("[x](https://example.com)"))
    }

    @Test
    fun markdownEmitsMediaBlockForTagLines() {
        val blocks = Markdown.parse("intro\n\n![chart.png]($url)\n\n[report.pdf](frange-media:y9?t=application%2Fpdf)\n\noutro")
        val media = blocks.filterIsInstance<MarkdownBlock.Media>()
        assertEquals(2, media.size)
        assertTrue(media[0].embed)
        assertFalse(media[1].embed)
        assertTrue(blocks.filterIsInstance<MarkdownBlock.Paragraph>().any { it.text.contains("intro") })
    }

    @Test
    fun formatBytesLabels() {
        assertEquals("69 B", MediaRef.formatBytes(69))
        assertEquals("2.0 KB", MediaRef.formatBytes(2056))
        assertEquals("1.5 MB", MediaRef.formatBytes(1536 * 1024))
        assertEquals("", MediaRef.formatBytes(-1))
    }
}
