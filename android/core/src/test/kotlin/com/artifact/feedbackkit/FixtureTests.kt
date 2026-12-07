package com.artifact.feedbackkit

import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.int
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.DynamicTest
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.TestFactory
import java.io.File

/** The repo's fixtures/, read in place: shared with test/fixtures.test.ts and FixtureTests.swift. */
object Fixtures {
    val root: File = File(System.getProperty("feedback.fixtures") ?: "../../fixtures")

    fun json(name: String): JsonObject = Json.parseToJsonElement(File(root, name).readText()).jsonObject

    fun name(set: JsonElement) = (set as? JsonObject)?.get("name")?.jsonPrimitive?.content ?: ""

    /** Expands `{ repeat, count }` texts and a set's `count`, as the Vitest side does. */
    fun expand(set: JsonObject): JsonElement? {
        val pins = set["pins"] as? JsonArray ?: return set["pins"]
        val expanded = pins.map { pin ->
            val obj = pin as? JsonObject ?: return@map pin
            val text = obj["text"] as? JsonObject
            val repeated = text?.get("repeat") as? JsonPrimitive
            val count = text?.get("count") as? JsonPrimitive
            if (repeated != null && repeated.isString && count != null) {
                JsonObject(obj + ("text" to JsonPrimitive(repeated.content.repeat(count.int))))
            } else obj
        }
        val count = (set["count"] as? JsonPrimitive)?.int
        return if (count != null) JsonArray(List(count) { expanded[0] }) else JsonArray(expanded)
    }

    fun comments(value: JsonElement): List<FeedbackComment> = value.jsonArray.map { item ->
        val o = item.jsonObject
        FeedbackComment(
            x = o.getValue("x").jsonPrimitive.content.toDouble(),
            y = o.getValue("y").jsonPrimitive.content.toDouble(),
            w = o["w"]?.jsonPrimitive?.content?.toDouble(),
            h = o["h"]?.jsonPrimitive?.content?.toDouble(),
            text = o.getValue("text").jsonPrimitive.content,
        )
    }
}

class MetaFixtureTests {
    private val vectors = Fixtures.json("meta.json").getValue("vectors").jsonArray

    @TestFactory
    fun everyVectorKeepsWhatTheRelayKeeps(): List<DynamicTest> {
        assertTrue(vectors.size >= 10)
        return vectors.map { v ->
            DynamicTest.dynamicTest(Fixtures.name(v)) {
                val o = v.jsonObject
                val raw = (o["raw"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                val kept = o.getValue("kept").jsonObject.mapValues { it.value.jsonPrimitive.content }
                assertEquals(kept, FeedbackMeta.parse(raw))
            }
        }
    }

    @TestFactory
    fun whatFeedbackKitSendsSurvivesTheRelay(): List<DynamicTest> = vectors.map { v ->
        DynamicTest.dynamicTest(Fixtures.name(v)) {
            val raw = (v.jsonObject["raw"] as? JsonPrimitive)?.takeIf { it.isString }?.content
            val kept = FeedbackMeta.parse(raw)
            // Sending the kept values again changes nothing: the client already applies the rules.
            val meta = FeedbackMeta(kept)
            assertEquals(kept, FeedbackMeta.parse(meta.json))
            assertEquals(kept, meta.values)
        }
    }
}

class TitleFixtureTests {
    @TestFactory
    fun titlesMatch(): List<DynamicTest> = Fixtures.json("title.json").getValue("vectors").jsonArray.map { v ->
        DynamicTest.dynamicTest(Fixtures.name(v)) {
            val o = v.jsonObject
            val title = FeedbackTitle.make(
                message = o["message"]?.jsonPrimitive?.content ?: "",
                platform = (o["platform"] as? JsonPrimitive)?.takeIf { it.isString }?.content,
                product = o["product"]?.jsonPrimitive?.content ?: "",
            )
            assertEquals(o.getValue("title").jsonPrimitive.content, title)
        }
    }
}

class PinsFixtureTests {
    private val fixture = Fixtures.json("pins.json")

    @TestFactory
    fun acceptsWhatTheRelayAccepts(): List<DynamicTest> = fixture.getValue("accept").jsonArray.map { set ->
        DynamicTest.dynamicTest(Fixtures.name(set)) {
            val parsed = CommentRules.parse(Fixtures.expand(set.jsonObject))
            assertNotNull(parsed)
            set.jsonObject["parsed"]?.let { assertEquals(Fixtures.comments(it), parsed) }
        }
    }

    @TestFactory
    fun rejectsWhatTheRelayRejects(): List<DynamicTest> {
        val sets = fixture.getValue("reject").jsonArray
        assertTrue(sets.size >= 10)
        return sets.map { set ->
            DynamicTest.dynamicTest(Fixtures.name(set)) { assertNull(CommentRules.parse(Fixtures.expand(set.jsonObject))) }
        }
    }

    @TestFactory
    fun theEncodedPinsFieldParsesBackUnchanged(): List<DynamicTest> = fixture.getValue("accept").jsonArray.map { set ->
        DynamicTest.dynamicTest(Fixtures.name(set)) {
            val comments = CommentRules.parse(Fixtures.expand(set.jsonObject))!!
            val field = CommentRules.json(comments)
            assertEquals(comments, CommentRules.parse(Json.parseToJsonElement(field)))
        }
    }
}

class ReportFixtureTests {
    @Test
    fun encodesTheFormTheWorkerFiles() {
        val fixture = Fixtures.json("report.json")
        val comments = Fixtures.comments(fixture.getValue("pins"))
        val meta = FeedbackMeta(FeedbackMeta.parse(fixture.getValue("meta").toString()))
        val png = byteArrayOf(0x89.toByte(), 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3)
        val report = FeedbackReport(
            message = fixture.getValue("message").jsonPrimitive.content,
            comments = comments,
            review = true,
            image = FeedbackImage(png, "image/png"),
            meta = meta,
        )
        val product = fixture.getValue("product").jsonPrimitive.content
        val form = report.form(product, boundary = "B")
        val parts = MultipartForm.decode(form.encoded(), "B")
        val fields = parts.associateBy { it.name }
        assertEquals(listOf("product", "message", "meta", "review", "pins", "image"), parts.map { it.name })
        assertEquals(product, fields.getValue("product").text)
        assertEquals("1", fields.getValue("review").text)
        assertEquals(comments, CommentRules.parse(Json.parseToJsonElement(fields.getValue("pins").text)))
        val sentMeta = fields.getValue("meta").text
        assertEquals("184", FeedbackMeta.parse(sentMeta)["uptime"])
        assertEquals(meta.values, FeedbackMeta.parse(sentMeta))
        assertEquals("image/png", fields.getValue("image").contentType)
        assertEquals("screenshot.png", fields.getValue("image").filename)
        assertTrue(png.contentEquals(fields.getValue("image").data))
        val expect = fixture.getValue("expect").jsonObject
        assertEquals(expect.getValue("title").jsonPrimitive.content, FeedbackTitle.make(report.message, meta["platform"], product))
    }
}

class InboxReceiptFixtureTests {
    private val fixture = Fixtures.json("inbox-receipt.json")

    @Test
    fun decodesTheInboxReceipt() {
        val receipt = FeedbackReceipt.from(fixture.getValue("body").jsonObject)
        assertNotNull(receipt)
        val expect = fixture.getValue("expect").jsonObject
        assertEquals(expect.getValue("inbox").jsonPrimitive.content.toBoolean(), receipt!!.isInbox)
        assertEquals(expect.getValue("number").jsonPrimitive.int, receipt.number)
        assertTrue(expect.getValue("issue") is JsonNull)
        assertNull(receipt.issue)
        val body = fixture.getValue("body").jsonObject
        assertEquals(body.getValue("entry").jsonPrimitive.content, receipt.entry)
        assertEquals(body.getValue("title").jsonPrimitive.content, receipt.title)
        assertEquals(receipt, FeedbackReceipt.decode(body.toString()))
    }
}
