package com.artifact.feedbackkit

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows

/** fixtures/report-multi.json: three screenshots in one report (docs/plans/2026-12-07-multi-screenshot-reports.md). */
class ReportMultiFixtureTests {
    private val fixture = Fixtures.json("report-multi.json")
    private val comments = CommentRules.parse(fixture.getValue("pins"))!!
    private val meta = FeedbackMeta(FeedbackMeta.parse(fixture.getValue("meta").toString()))
    private val shots = fixture.getValue("shots").jsonArray.map {
        val o = it.jsonObject
        FeedbackShot(o["route"]?.jsonPrimitive?.content, o["capturedAt"]?.jsonPrimitive?.content?.let(FeedbackReport::parseIso8601))
    }
    private val images = (0 until fixture.getValue("images").jsonPrimitive.int).map { i ->
        FeedbackImage(byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, i.toByte()), "image/png")
    }
    private val fields = fixture.getValue("expect").jsonObject.getValue("fields").jsonArray.map { it.jsonPrimitive.content }
    private val message = fixture.getValue("message").jsonPrimitive.content

    private fun parts(report: FeedbackReport) = MultipartForm.decode(report.form("menagerie", boundary = "B").encoded(), "B")

    /** The sheet's draft with the fixture's comments on three pages. */
    private fun draft() = FeedbackDraft().apply {
        syncPages(3)
        for (c in this@ReportMultiFixtureTests.comments) {
            selectPage(c.image ?: 0)
            comments.add(c.copy(image = null))
        }
        message = this@ReportMultiFixtureTests.message
    }

    @Test
    fun encodesTheFormTheWorkerFiles() {
        val report = FeedbackReport(message, comments, review = true, images = images, meta = meta, shots = shots)
        val parts = parts(report)
        assertEquals(fields, parts.map { it.name })
        val pins = Json.parseToJsonElement(parts.first { it.name == "pins" }.text).jsonArray
        assertEquals(listOf(0, 2, 2), pins.map { it.jsonObject.getValue("image").jsonPrimitive.int })
        assertEquals(comments, CommentRules.parse(pins))
        assertEquals(fixture.getValue("shots"), Json.parseToJsonElement(parts.first { it.name == "shots" }.text))
        val sent = parts.filter { it.name == "image" }
        assertEquals(images.size, sent.size)
        sent.forEachIndexed { i, part ->
            assertTrue(images[i].data.contentEquals(part.data))
            assertEquals("image/png", part.contentType)
            assertEquals("screenshot.png", part.filename)
        }
        assertEquals(meta.values, FeedbackMeta.parse(parts.first { it.name == "meta" }.text))
    }

    @Test
    fun theDraftBuildsTheSameReport() {
        val draft = draft()
        assertEquals(listOf(0, 1, 2), draft.pagesToSend(5))
        val report = draft.report(images, shots, pinMode = true, meta = meta, maxScreenshots = 5)
        assertEquals(comments, report.comments)
        assertEquals(fields, parts(report).map { it.name })
    }

    /** A relay without `maxScreenshots` keeps only the first image: send the selected one with its comments. */
    @Test
    fun withoutMaxScreenshotsOnlyTheSelectedScreenshotIsSent() {
        val draft = draft()
        draft.selectPage(2)
        assertEquals(listOf(2), draft.pagesToSend(null))
        val report = draft.report(listOf(images[2]), listOf(shots[2]), pinMode = true, meta = meta, maxScreenshots = null)
        assertEquals(listOf("Too much space here", "This toggle does nothing"), report.comments.map { it.text })
        assertTrue(report.comments.all { it.image == null })
        val parts = parts(report)
        assertEquals(listOf("product", "message", "meta", "review", "pins", "image"), parts.map { it.name })
        assertTrue(images[2].data.contentEquals(parts.last().data))
        val pins = Json.parseToJsonElement(parts.first { it.name == "pins" }.text).jsonArray
        assertTrue(pins.all { !(it as JsonObject).containsKey("image") })
    }

    @Test
    fun settingsReadMaxScreenshots() {
        assertEquals(5, FeedbackSettings.from(Json.parseToJsonElement("""{"reviewMode":"pins","maxScreenshots":5}""").jsonObject).maxScreenshots)
        assertNull(FeedbackSettings.from(Json.parseToJsonElement("""{"reviewMode":"pins"}""").jsonObject).maxScreenshots)
    }

    @Test
    fun aSixthImageOrAnOutOfRangeIndexIsRefused() {
        assertThrows<FeedbackError> { FeedbackReport("Hi", images = List(6) { images[0] }).form("m") }
        assertThrows<FeedbackError> { FeedbackReport("Hi", listOf(FeedbackComment(0.1, 0.1, text = "x", image = 3)), images = images).form("m") }
        assertNull(CommentRules.parse(Json.parseToJsonElement("""[{"x":0.1,"y":0.1,"text":"x","image":5}]""")))
        assertNull(CommentRules.parse(Json.parseToJsonElement("""[{"x":0.1,"y":0.1,"text":"x","image":1.5}]""")))
    }

    @Test
    fun eachImageGetsItsShareOfTheBudget() {
        assertEquals(FeedbackLimits.MAX_IMAGE_BYTES, FeedbackLimits.imageBytes(1))
        assertEquals(5 * 1024 * 1024, FeedbackLimits.imageBytes(5))
        val big = FeedbackImage(ByteArray(6 * 1024 * 1024), "image/jpeg")
        assertEquals(FeedbackError.ImageTooLarge, assertThrows<FeedbackError> { FeedbackReport("Hi", images = List(5) { big }).form("m") })
        assertNotNull(FeedbackReport("Hi", images = listOf(big)).form("m"))
    }
}

class DraftPagesTests {
    @Test
    fun limitsCountEveryPage() {
        val draft = FeedbackDraft()
        draft.syncPages(2)
        repeat(FeedbackLimits.MAX_COMMENTS) { i ->
            draft.selectPage(i % 2)
            draft.tap(0.1, i / 40.0)
            draft.focusedText = "c$i"
            draft.collapse()
        }
        assertEquals(FeedbackLimits.MAX_COMMENTS, draft.commentCount)
        draft.tap(0.9, 0.9)
        assertEquals(FeedbackLimits.MAX_COMMENTS, draft.commentCount)
        assertNotNull(draft.status)
    }

    @Test
    fun charactersCountEveryPage() {
        val draft = FeedbackDraft()
        draft.syncPages(2)
        draft.tap(0.1, 0.1)
        draft.focusedText = "a".repeat(2000)
        assertTrue(draft.collapse())
        draft.selectPage(1)
        draft.tap(0.1, 0.1)
        draft.focusedText = "b".repeat(1001)
        assertFalse(draft.collapse())
    }

    @Test
    fun numbersRunAcrossPagesAndRemovingAPageDropsItsComments() {
        val draft = FeedbackDraft()
        draft.syncPages(3)
        for (page in 0 until 3) {
            draft.selectPage(page)
            draft.tap(0.5, 0.5)
            draft.focusedText = "p$page"
            draft.collapse()
        }
        draft.selectPage(2)
        assertEquals(2, draft.numberOffset)
        draft.removePage(1)
        assertEquals(2, draft.pages.size)
        assertEquals(1, draft.selected)
        assertEquals(listOf("p2"), draft.comments.map { it.text })
        assertEquals(1, draft.numberOffset)
        draft.removePage(0)
        draft.removePage(0)
        assertEquals(1, draft.pages.size)
    }

    @Test
    fun switchingPagesSavesTheOpenBubbleAndCopiesArePages() {
        val draft = FeedbackDraft()
        draft.syncPages(2)
        draft.tap(0.2, 0.2)
        draft.focusedText = "kept"
        assertTrue(draft.selectPage(1))
        assertNull(draft.focused)
        assertEquals(listOf("kept"), draft.pages[0].comments.map { it.text })
        draft.addMarkup(FeedbackMarkup(FeedbackMarkup.Tool.Box, listOf(Point(0.1, 0.1), Point(0.3, 0.3))))
        assertEquals(1, draft.pages[1].markup.size)
        assertTrue(draft.pages[0].markup.isEmpty())
        val copy = draft.copy()
        copy.selectPage(0)
        copy.comments.clear()
        assertEquals(1, draft.pages[0].comments.size)
        assertEquals(1, draft.selected)
        assertTrue(draft.hasMarkup)
    }
}
