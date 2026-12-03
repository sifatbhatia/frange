package app.frange.kit

import org.junit.Assert.assertEquals
import org.junit.Test

class ImagePrepTest {
    @Test
    fun keepsGifUntouched() {
        assertEquals(
            ImagePrep.Plan.Keep,
            ImagePrep.plan("image/gif", "clip.gif", 4000, 3000, 20 * 1024 * 1024),
        )
        assertEquals(
            ImagePrep.Plan.Keep,
            ImagePrep.plan("application/octet-stream", "clip.GIF", 4000, 3000, 5000),
        )
    }

    @Test
    fun keepsSmallPngAndWebp() {
        assertEquals(
            ImagePrep.Plan.Keep,
            ImagePrep.plan("image/png", "shot.png", 1080, 1920, 300 * 1024),
        )
        assertEquals(
            ImagePrep.Plan.Keep,
            ImagePrep.plan("image/webp", "shot.webp", 2048, 2048, ImagePrep.KEEP_MAX_BYTES),
        )
    }

    @Test
    fun transcodesBigPng() {
        assertEquals(
            ImagePrep.Plan.Transcode,
            ImagePrep.plan("image/png", "shot.png", 4000, 3000, 100 * 1024),
        )
        assertEquals(
            ImagePrep.Plan.Transcode,
            ImagePrep.plan("image/webp", "shot.webp", 1000, 1000, ImagePrep.KEEP_MAX_BYTES + 1),
        )
    }

    @Test
    fun transcodesJpegHeicAvifAndUnknown() {
        assertEquals(ImagePrep.Plan.Transcode, ImagePrep.plan("image/jpeg", "a.jpg", 100, 100, 10))
        assertEquals(ImagePrep.Plan.Transcode, ImagePrep.plan("image/heic", "a.heic", 100, 100, 10))
        assertEquals(ImagePrep.Plan.Transcode, ImagePrep.plan("image/avif", "a.avif", 100, 100, 10))
        assertEquals(ImagePrep.Plan.Transcode, ImagePrep.plan("application/octet-stream", "a.bin", -1, -1, 10))
    }

    @Test
    fun outputNameAndMime() {
        assertEquals("IMG_1.jpg", ImagePrep.outputName("IMG_1.HEIC", png = false))
        assertEquals("IMG_1.png", ImagePrep.outputName("IMG_1.HEIC", png = true))
        assertEquals("noext.jpg", ImagePrep.outputName("noext", png = false))
        assertEquals("image/jpeg", ImagePrep.outputMime(png = false))
        assertEquals("image/png", ImagePrep.outputMime(png = true))
    }
}
