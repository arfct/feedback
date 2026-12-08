package com.artifact.feedbackkit

import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import kotlin.math.abs

class MetaTests {
    @Test
    fun buildsMetaFromWhatThePlatformReads() {
        val meta = FeedbackMetaBuilder.build(
            platform = "Android", version = "1.0", build = "1", osVersion = "16", device = "Google Pixel 9",
            locale = "en_US", uptimeSeconds = 42, route = "/settings",
        )
        assertEquals("Android", meta["platform"])
        assertEquals("/settings", meta["route"])
        assertEquals("42", meta["uptime"])
        assertTrue(FeedbackMeta.keys.containsAll(meta.values.keys))
        assertEquals("""{"build":"1","device":"Google Pixel 9","locale":"en_US","osVersion":"16","platform":"Android","route":"/settings","uptime":42,"version":"1.0"}""", meta.json)
    }

    @Test
    fun namesTheDeviceOnce() {
        assertEquals("Google Pixel 9", FeedbackMetaBuilder.deviceName("Google", "Pixel 9"))
        assertEquals("Google sdk_gphone64_arm64", FeedbackMetaBuilder.deviceName("Google", "sdk_gphone64_arm64"))
        assertEquals("SM-S928B", FeedbackMetaBuilder.deviceName("", "SM-S928B"))
        assertEquals("Samsung SM-S928B", FeedbackMetaBuilder.deviceName("samsung", "SM-S928B"))
        assertEquals("Pixel 9", FeedbackMetaBuilder.deviceName("Pixel", "Pixel 9"))
    }

    @Test
    fun dropsUnknownKeysAndCleansValues() {
        val meta = FeedbackMeta(mapOf("email" to "a@b.c", "route" to " /a\n/b ", "build" to ""))
        assertEquals(mapOf("route" to "/a /b"), meta.values)
    }

    @Test
    fun escapesStringsInTheField() {
        val meta = FeedbackMeta(mapOf("route" to "/a\"b\\c/é"))
        assertEquals(mapOf("route" to "/a\"b\\c/é"), FeedbackMeta.parse(meta.json))
    }
}

class DraftTests {
    @Test
    fun tapPlacesANumberedPinAndFocusesIt() {
        val draft = FeedbackDraft()
        draft.tap(0.2, 0.3)
        assertEquals(1, draft.comments.size)
        assertEquals(0, draft.focused)
        draft.focusedText = "Label cut off"
        draft.tap(0.9, 0.9) // collapses rather than placing a second pin
        assertNull(draft.focused)
        assertEquals(listOf(FeedbackComment(0.2, 0.3, text = "Label cut off")), draft.comments)
    }

    @Test
    fun dragPlacesARegionAndATapInsideRefocusesIt() {
        val draft = FeedbackDraft()
        draft.drag(Point(0.6, 0.5), Point(0.2, 0.1))
        assertTrue(draft.comments.first().isRegion)
        assertTrue(abs((draft.comments.first().w ?: 0.0) - 0.4) < 1e-9)
        draft.focusedText = "Too much space"
        draft.collapse()
        draft.tap(0.3, 0.3)
        assertEquals(0, draft.focused)
        assertEquals(1, draft.comments.size)
    }

    @Test
    fun emptyCommentsAreDroppedAndDeletingRenumbers() {
        val draft = FeedbackDraft()
        draft.tap(0.1, 0.1)
        draft.collapse()
        assertTrue(draft.comments.isEmpty())
        for (i in 0 until 3) {
            draft.tap(0.1 * (i + 1), 0.1)
            draft.focusedText = "c$i"
            draft.collapse()
        }
        draft.focus(1)
        draft.deleteFocused()
        assertEquals(listOf("c0", "c2"), draft.comments.map { it.text })
        assertEquals("Comment 2 removed.", draft.status)
    }

    @Test
    fun refusesTheTwentyFirstComment() {
        val draft = FeedbackDraft()
        repeat(21) {
            draft.tap(0.5, 0.5)
            draft.focusedText = "x"
            draft.collapse()
        }
        assertEquals(20, draft.comments.size)
        assertEquals("Use up to 20 comments.", draft.status)
    }

    @Test
    fun keepsAnOverlongCommentOpen() {
        val draft = FeedbackDraft()
        draft.tap(0.5, 0.5)
        draft.focusedText = "a".repeat(3001)
        assertFalse(draft.collapse())
        assertEquals(0, draft.focused)
        assertNotNull(draft.status)
    }

    @Test
    fun drawingAndUndo() {
        val draft = FeedbackDraft()
        draft.select(FeedbackDraft.Tool.Draw(FeedbackMarkup.Tool.Box))
        draft.addMarkup(FeedbackMarkup(FeedbackMarkup.Tool.Box, listOf(Point(0.1, 0.1), Point(0.1, 0.1))))
        assertFalse(draft.canUndo)
        draft.addMarkup(FeedbackMarkup(FeedbackMarkup.Tool.Box, listOf(Point(0.1, 0.1), Point(0.4, 0.3))))
        assertTrue(draft.canUndo)
        draft.undo()
        assertTrue(draft.markup.isEmpty())
    }

    @Test
    fun copiesAreIndependent() {
        val draft = FeedbackDraft()
        draft.tap(0.5, 0.5)
        val copy = draft.copy()
        copy.focusedText = "changed"
        assertEquals("", draft.focusedText)
        assertEquals(0, copy.focused)
    }

    @Test
    fun pinModeSendsReviewEvenWithoutComments() {
        val draft = FeedbackDraft()
        draft.message = "Whole screen"
        val image = FeedbackImage(byteArrayOf(1), "image/png")
        assertTrue(draft.report(image, pinMode = true, meta = FeedbackMeta()).review)
        assertFalse(draft.report(image, pinMode = false, meta = FeedbackMeta()).review)
    }
}

class BubbleLayoutTests {
    private val screen = Rect(16.0, 60.0, 370.0, 700.0)

    @Test
    fun sitsBelowRightOfThePin() {
        val f = BubbleLayout.frame(Point(100.0, 200.0), Size(200.0, 44.0), screen)
        assertEquals(Point(110.0, 210.0), f.origin)
    }

    @Test
    fun flipsAndClampsNearEdges() {
        val f = BubbleLayout.frame(Point(380.0, 750.0), Size(200.0, 44.0), screen)
        assertTrue(screen.contains(f))
        assertTrue(f.maxX <= 380 - BubbleLayout.GAP)
        assertTrue(f.maxY <= 750 - BubbleLayout.GAP)
        val wide = BubbleLayout.frame(Point(20.0, 70.0), Size(500.0, 44.0), screen)
        assertEquals(screen.minX, wide.minX)
    }

    @Test
    fun liftsTheCanvasAboveTheKeyboard() {
        assertEquals(92.0, BubbleLayout.lift(Rect(0.0, 500.0, 10.0, 100.0), keyboardTop = 520.0))
        assertEquals(0.0, BubbleLayout.lift(Rect(0.0, 100.0, 10.0, 100.0), keyboardTop = 520.0))
    }
}

class PinTests {
    private val bounds = Rect(10.0, 50.0, 380.0, 700.0)
    private val size = Size(28.0, 28.0)

    @Test
    fun bottomLeftCornerOnItsPoint() {
        val pin = BubbleLayout.pin(Point(200.0, 300.0), size, bounds)
        assertEquals(BubbleLayout.Corner.BottomLeft, pin.corner)
        assertEquals(Point(200.0, 272.0), pin.frame.origin)
    }

    @Test
    fun rightEdgeUsesTheBottomRightCorner() {
        val pin = BubbleLayout.pin(Point(380.0, 300.0), size, bounds)
        assertEquals(BubbleLayout.Corner.BottomRight, pin.corner)
        assertEquals(380.0, pin.frame.maxX)
        assertEquals(300.0, pin.frame.maxY)
    }

    @Test
    fun topEdgeUsesTheTopLeftCorner() {
        val pin = BubbleLayout.pin(Point(100.0, 60.0), size, bounds)
        assertEquals(BubbleLayout.Corner.TopLeft, pin.corner)
        assertEquals(Point(100.0, 60.0), pin.frame.origin)
    }

    @Test
    fun topRightCorner() {
        val pin = BubbleLayout.pin(Point(385.0, 52.0), size, bounds)
        assertEquals(BubbleLayout.Corner.TopRight, pin.corner)
        assertEquals(385.0, pin.frame.maxX)
        assertEquals(52.0, pin.frame.minY)
    }
}

class EditLayoutTests {
    @Test
    fun fillsTheHeightOfATallSpace() {
        // Pixel 9 in dp: 412×923, status bar 52, toolbar top at 835.
        val frame = EditLayout.screenshot(Size(1080.0, 2424.0), Size(412.0, 923.0), top = 116.0, toolbarTop = 835.0)
        assertTrue(frame.maxY <= 835 - 12 + 0.001)
        assertTrue(frame.minY >= 116 + 12 - 0.001)
        assertTrue(abs((frame.minY - 128) - (823 - frame.maxY)) < 0.001)
        assertTrue(abs(frame.midX - 206) < 0.001)
        assertTrue(abs(frame.width / frame.height - 1080.0 / 2424.0) < 0.001)
    }

    @Test
    fun fillsTheWidthOfAWideSpace() {
        val frame = EditLayout.screenshot(Size(1000.0, 1000.0), Size(400.0, 900.0), top = 50.0, toolbarTop = 800.0)
        assertEquals(376.0, frame.width)
        assertEquals(12.0, frame.minX)
        assertTrue(abs(frame.midY - 425) < 0.001)
    }

    @Test
    fun staysInTheSpaceBesideASideBar() {
        val space = Rect(0.0, 30.0, 600.0, 960.0)
        val frame = EditLayout.screenshot(Size(1398.0, 2034.0), space)
        assertTrue(frame.maxX <= space.maxX)
        assertTrue(abs(frame.midX - space.midX) < 0.001)
        assertTrue(frame.minY >= space.minY + 12 - 0.001)
        assertTrue(frame.maxY <= space.maxY - 12 + 0.001)
        assertTrue(abs(frame.width - 576) < 0.001 || abs(frame.height - 936) < 0.001)
    }

    // The strip goes on whichever side the fitted screenshot has room to spare.
    @Test
    fun stripDownTheLeftOnAPortraitPhone() {
        // Pixel 9 in dp, inside the bars.
        assertTrue(EditLayout.stripOnLeft(Size(1080.0, 2424.0), Rect(0.0, 116.0, 412.0, 719.0), stripHeight = 76.0, columnWidth = 68.0))
    }

    @Test
    fun stripAcrossTheTopWhenThereIsHeightToSpare() {
        assertFalse(EditLayout.stripOnLeft(Size(1398.0, 2034.0), Rect(0.0, 30.0, 600.0, 960.0), stripHeight = 76.0, columnWidth = 68.0))
    }

    @Test
    fun stripAcrossTheTopForLandscapeShots() {
        assertFalse(EditLayout.stripOnLeft(Size(2424.0, 1080.0), Rect(0.0, 116.0, 412.0, 719.0), stripHeight = 76.0, columnWidth = 68.0))
    }
}

class DisplayCornerTests {
    @Test
    fun scalesWithTheScreenshot() {
        assertEquals(62 * 0.8, DisplayCorner.scaled(62.0, drawnWidth = 321.6, screenWidth = 402.0), 1e-9)
        assertEquals(62.0, DisplayCorner.scaled(62.0, drawnWidth = 402.0, screenWidth = 402.0))
        assertTrue(abs(DisplayCorner.scaled(55.0, 120.0, 400.0) - 16.5) < 0.0001)
    }

    @Test
    fun squareScreensStaySquare() = assertEquals(0.0, DisplayCorner.scaled(0.0, 300.0, 375.0))

    @Test
    fun degenerateSizesGiveZero() {
        assertEquals(0.0, DisplayCorner.scaled(55.0, 0.0, 402.0))
        assertEquals(0.0, DisplayCorner.scaled(55.0, 300.0, 0.0))
    }
}

class ImageEncoderTests {
    /** A codec whose output sizes are scripted per scale, recording what it was asked. */
    private class FakeCodec(val pngSize: (Double) -> Int, val jpegSize: (Double) -> Int) : FeedbackBitmapCodec {
        val calls = mutableListOf<String>()
        override fun png(scale: Double): ByteArray { calls += "png@$scale"; return ByteArray(pngSize(scale)) }
        override fun jpeg(scale: Double, quality: Double): ByteArray { calls += "jpeg@$scale q$quality"; return ByteArray(jpegSize(scale)) }
    }

    @Test
    fun keepsThePNGWhenItFits() {
        val codec = FakeCodec({ 100 }, { 50 })
        val image = FeedbackImageEncoder.encode(codec, limit = 1000)!!
        assertEquals("image/png", image.mimeType)
        assertEquals("screenshot.png", image.filename)
        assertEquals(listOf("png@1.0"), codec.calls)
    }

    @Test
    fun fallsBackToJPEGThenShrinks() {
        val codec = FakeCodec({ s -> (5000 * s * s).toInt() }, { s -> (2000 * s * s).toInt() })
        val image = FeedbackImageEncoder.encode(codec, limit = 1000)!!
        assertEquals("image/jpeg", image.mimeType)
        assertEquals("screenshot.jpg", image.filename)
        assertTrue(image.data.size <= 1000)
        assertEquals(listOf("png@1.0", "jpeg@1.0 q0.85", "png@0.7", "jpeg@0.7 q0.85"), codec.calls)
    }

    @Test
    fun givesUpAfterFourRounds() {
        assertNull(FeedbackImageEncoder.encode(FakeCodec({ 5000 }, { 5000 }), limit = 1000))
    }

    @Test
    fun lineWeightFollowsTheWebSheet() {
        assertEquals(4.0, FeedbackImageEncoder.weight(300))
        assertEquals(7.0, FeedbackImageEncoder.weight(1080))
        assertEquals(10.0, FeedbackImageEncoder.weight(1440))
    }
}

class MultipartTests {
    @Test
    fun escapesQuotesAndLineBreaksInNames() {
        val form = MultipartForm("B")
        form.add("a\"b", "x\ny")
        val body = form.encoded().toString(Charsets.UTF_8)
        assertEquals("--B\r\nContent-Disposition: form-data; name=\"a%22b\"\r\n\r\nx\ny\r\n--B--\r\n", body)
    }
}
