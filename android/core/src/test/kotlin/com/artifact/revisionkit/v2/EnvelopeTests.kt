package com.artifact.revisionkit.v2

import com.artifact.revisionkit.FeedbackComment
import com.artifact.revisionkit.FeedbackError
import com.artifact.revisionkit.FeedbackRequest
import com.artifact.revisionkit.FeedbackResponse
import com.artifact.revisionkit.FeedbackTransport
import com.artifact.revisionkit.MultipartForm
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.jsonObject
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNotNull
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertThrows
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import java.io.File
import java.time.Instant

/** Compares parsed JSON: object key order and number formatting (1080 and 1080.0) don't matter. */
internal object JsonSame {
    fun normal(e: JsonElement): Any? = when (e) {
        is JsonNull -> null
        is JsonObject -> e.mapValues { normal(it.value) }
        is JsonArray -> e.map { normal(it) }
        is JsonPrimitive -> when {
            e.isString -> e.content
            e.booleanOrNull != null -> e.booleanOrNull
            else -> e.doubleOrNull
        }
    }
}

private fun fixture(name: String): JsonObject {
    val root = File(System.getProperty("feedback.fixtures") ?: "../../fixtures")
    return Json.parseToJsonElement(File(root, "v2/$name").readText()).jsonObject
}

/** The inputs that report-android-system.json was written from. */
private fun androidSystemInputs() = SystemCaptureReport.build(
    id = "c3a1f7d2-9e44-4b61-a2f8-0d5e6f7a8b90",
    product = "demo",
    createdAt = Instant.parse("2026-12-19T18:31:40Z"),
    clientVersion = "0.1.0",
    message = "Two screens from checkout. The total changes between them.",
    shots = listOf(
        CapturedShot(ByteArray(350112), "image/png", 1080, 2400, burned = false, label = "Cart"),
        CapturedShot(ByteArray(361877), "image/png", 1080, 2400, burned = true, label = "Payment"),
    ),
    comments = listOf(FeedbackComment(x = 0.5, y = 0.72137, text = "Total is 2 higher here.", image = 1)),
    device = DeviceFacts(
        osVersion = "16", model = "Pixel 9", locale = "en-US", timezone = "America/Los_Angeles",
        screenWidth = 1080, screenHeight = 2400, density = 2.625, dark = false,
    ),
)

class EnvelopeFixtureTests {
    @Test
    fun fixedInputsEncodeToTheAndroidSystemFixture() {
        val (envelope, parts) = androidSystemInputs()
        val encoded = Json.parseToJsonElement(envelope.encoded())
        assertEquals(JsonSame.normal(fixture("report-android-system.json")), JsonSame.normal(encoded))
        assertEquals(listOf("shot-1", "shot-2"), parts.map { it.id })
        assertNull(EnvelopeRules.problem(envelope))
    }

    @Test
    fun wholeNumbersAreWrittenWithoutAFraction() {
        val text = androidSystemInputs().first.encoded()
        assertTrue("\"width\":1080," in text, text)
        assertTrue("\"x\":0.5," in text, text)
        assertTrue("\"createdAt\":\"2026-12-19T18:31:40Z\"" in text, text)
    }

    @Test
    fun theMinimalFixtureRoundTripsThroughTheModel() {
        val expected = fixture("report-minimal.json")
        val envelope = ReportEnvelope(
            id = (expected["id"] as JsonPrimitive).content,
            product = (expected["product"] as JsonPrimitive).content,
            createdAt = Instant.parse((expected["createdAt"] as JsonPrimitive).content),
            client = expected["client"]!!.jsonObject.let {
                ReportClient((it["name"] as JsonPrimitive).content, (it["version"] as JsonPrimitive).content,
                    ClientKind.entries.first { k -> k.raw == (it["kind"] as JsonPrimitive).content })
            },
            message = (expected["message"] as? JsonPrimitive)?.content,
            kind = (expected["kind"] as? JsonPrimitive)?.content?.let { raw -> ReportKind.entries.first { it.raw == raw } },
        )
        val keys = expected.keys - setOf("schema", "id", "product", "createdAt", "client", "message", "kind")
        assertTrue(keys.isEmpty(), "report-minimal.json has fields this test doesn't map: $keys")
        assertEquals(JsonSame.normal(expected), JsonSame.normal(envelope.json()))
    }

    private fun build(app: ReportedApp? = null, destination: String? = null, id: String = "c3a1f7d2-9e44-4b61-a2f8-0d5e6f7a8b90", at: Instant = Instant.EPOCH) =
        SystemCaptureReport.build(
            id, "demo", at, "0.1.0", "Hi",
            listOf(CapturedShot(ByteArray(10), "image/jpeg", 10, 20, burned = false)), emptyList(), DeviceFacts(),
            app = app, destination = destination,
        )

    @Test
    fun noAppSendsASystemSurfaceThatNamesNothing() {
        val context = build().first.json()["context"]!!.jsonObject
        assertEquals(Json.parseToJsonElement("""{"kind":"system"}"""), context["surface"])
        assertNull(context["app"])
        assertNull(build().first.json()["annotations"])
    }

    @Test
    fun aChosenAppSendsItsNamePackageVersionAndBuild() {
        val context = build(ReportedApp("org.example.gallery", "Gallery", "2.3.1", "418")).first.json()["context"]!!.jsonObject
        assertEquals(Json.parseToJsonElement("""{"kind":"app","package":"org.example.gallery","appName":"Gallery"}"""), context["surface"])
        assertEquals(Json.parseToJsonElement("""{"id":"org.example.gallery","version":"2.3.1","build":"418"}"""), context["app"])
    }

    @Test
    fun anAppWithoutReadableVersionLeavesThemOut() {
        val context = build(ReportedApp("org.example.gallery")).first.json()["context"]!!.jsonObject
        assertEquals(Json.parseToJsonElement("""{"kind":"app","package":"org.example.gallery"}"""), context["surface"])
        assertEquals(Json.parseToJsonElement("""{"id":"org.example.gallery"}"""), context["app"])
    }

    @Test
    fun routingDestinationIsSentOnlyWhenOneIsChosen() {
        assertEquals(Json.parseToJsonElement("""{"destination":"slack"}"""), build(destination = "slack").first.json()["routing"])
        assertNull(build().first.json()["routing"])
        assertNull(EnvelopeRules.problem(build(destination = "slack").first))
        assertEquals("/routing/destination", EnvelopeRules.problem(build(destination = "Not One").first)?.first)
    }

    @Test
    fun aRetryResendsTheFirstAttemptAndOtherContentIsANewReport() {
        val attempts = ReportAttempts()
        val second = "11111111-2222-4333-8444-555555555555"
        val later = Instant.ofEpochSecond(60)
        val first = attempts.resolve(build(destination = "github"))
        assertEquals(first.first, attempts.resolve(build(destination = "github", id = second, at = later)).first)
        assertEquals(second, attempts.resolve(build(destination = "slack", id = second, at = later)).first.id)
        assertEquals(second, attempts.resolve(build(ReportedApp("a.b"), "github", second, later)).first.id)
        assertEquals(first.first.id, attempts.resolve(build(destination = "github", id = second, at = later)).first.id)
    }
}

class EnvelopeRulesTests {
    private val base = androidSystemInputs().first

    @Test
    fun rulesNameThePathOfTheFirstFailure() {
        assertEquals("/id", EnvelopeRules.problem(base.copy(id = "C3A1F7D2-9E44-4B61-A2F8-0D5E6F7A8B90"))?.first)
        assertEquals("/product", EnvelopeRules.problem(base.copy(product = "Demo"))?.first)
        assertEquals("/message", EnvelopeRules.problem(base.copy(message = "x".repeat(5001)))?.first)
        assertEquals("/context/surface", EnvelopeRules.problem(base.copy(context = null))?.first)
        assertEquals("/annotations/0/attachment", EnvelopeRules.problem(base.copy(annotations = listOf(ReportAnnotation("shot-9", 0.1, 0.1))))?.first)
        val six = (1..6).map { ReportAttachment("shot-$it", AttachmentType.Screenshot, "image/png", 1) }
        assertEquals("/attachments", EnvelopeRules.problem(base.copy(attachments = six, annotations = emptyList()))?.first)
        val longComments = (1..2).map { ReportAnnotation("shot-1", 0.1, 0.1, text = "x".repeat(1501)) }
        assertEquals("/annotations", EnvelopeRules.problem(base.copy(annotations = longComments))?.first)
        val tooMany = (1..21).map { ReportAnnotation("shot-1", 0.1, 0.1) }
        assertEquals("/annotations", EnvelopeRules.problem(base.copy(annotations = tooMany))?.first)
        assertEquals("", EnvelopeRules.problem(base.copy(message = null, attachments = emptyList(), annotations = emptyList()))?.first)
    }
}

class RelayV2Tests {
    private class Recorder(val status: Int, val body: String) : FeedbackTransport {
        val requests = mutableListOf<FeedbackRequest>()
        override suspend fun send(request: FeedbackRequest): FeedbackResponse {
            requests += request
            return FeedbackResponse(status, body.toByteArray())
        }
    }

    private val receipt = """{"id":"c3a1f7d2-9e44-4b61-a2f8-0d5e6f7a8b90","number":143,"status":"new",
        "statusUrl":"https://feedback.artifact.com/r/c3a1#st_x",
        "deliveries":[{"adapter":"github","state":"delivered","url":"https://github.com/arfct/demo/issues/211"},{"adapter":"slack","state":"pending"}],
        "replayed":false}"""

    @Test
    fun sendPostsAReportPartAndOnePartPerAttachment() = runTest {
        val (envelope, parts) = androidSystemInputs()
        val transport = Recorder(201, receipt)
        val relay = FeedbackRelayV2("http://10.0.2.2:8821/", transport)
        val result = relay.send(EnvelopeUpload(envelope, parts, boundary = "B"), "gho_test")
        val request = transport.requests.single()
        assertEquals("POST", request.method)
        assertEquals("http://10.0.2.2:8821/v2/reports", request.url)
        assertEquals("token gho_test", request.header("Authorization"))
        assertEquals("multipart/form-data; boundary=B", request.header("Content-Type"))
        val sent = MultipartForm.decode(request.body!!, "B")
        assertEquals(listOf("report", "shot-1", "shot-2"), sent.map { it.name })
        assertEquals("application/json", sent[0].contentType)
        assertNull(sent[0].filename)
        assertEquals(JsonSame.normal(fixture("report-android-system.json")), JsonSame.normal(Json.parseToJsonElement(sent[0].text)))
        assertEquals("shot-1.png", sent[1].filename)
        assertEquals(350112, sent[1].data.size)
        assertEquals(143, result.number)
        assertEquals("https://github.com/arfct/demo/issues/211", result.primaryUrl)
        assertEquals(2, result.deliveries.size)
    }

    @Test
    fun aMissingPartIsRefusedBeforeSending() = runTest {
        val (envelope, parts) = androidSystemInputs()
        val transport = Recorder(201, receipt)
        assertThrows(FeedbackError.InvalidReport::class.java) {
            kotlinx.coroutines.runBlocking { FeedbackRelayV2("http://x", transport).send(EnvelopeUpload(envelope, parts.take(1)), "t") }
        }
        assertTrue(transport.requests.isEmpty())
    }

    @Test
    fun relayErrorsMapToFeedbackErrors() = runTest {
        val (envelope, parts) = androidSystemInputs()
        val conflict = Recorder(409, """{"error":"id_conflict","message":"A different report has this id."}""")
        val e = runCatching { FeedbackRelayV2("http://x", conflict).send(EnvelopeUpload(envelope, parts), "t") }.exceptionOrNull()
        assertEquals(FeedbackError.Rejected(409, "id_conflict", "A different report has this id."), e)
        val noToken = Recorder(401, """{"error":"no_credential","message":"Sign in."}""")
        val e2 = runCatching { FeedbackRelayV2("http://x", noToken).send(EnvelopeUpload(envelope, parts), null) }.exceptionOrNull()
        assertEquals(FeedbackError.Rejected(401, "no_credential", "Sign in."), e2)
    }

    @Test
    fun productsAcceptsObjectsNamesAndABareArray() = runTest {
        val transport = Recorder(200, """{"products":[{"product":"menagerie","repo":"arfct/menagerie","canPush":true},{"name":"demo"},"atlas"]}""")
        val list = FeedbackRelayV2("http://x", transport).products("t")
        assertEquals(listOf("menagerie", "demo", "atlas"), list.map { it.name })
        assertTrue(list[0].canPush)
        assertEquals("http://x/v2/products", transport.requests.single().url)
        assertEquals(listOf("a", "b"), ProductAccess.decodeList("""["a","b","a"]""")?.map { it.name })
        assertNull(ProductAccess.decodeList("""{"nope":1}"""))
    }

    @Test
    fun productsDecodeTheirDestinationsInOrder() {
        val list = ProductAccess.decodeList("""{"products":[{"product":"demo","destinations":["slack","github","slack",3]},{"product":"old"},{"product":"one","destinations":["github"]}]}""")!!
        assertEquals(listOf(listOf("slack", "github"), emptyList(), listOf("github")), list.map { it.destinations })
        assertEquals(listOf("demo", "demo: Slack", "demo: GitHub"), list[0].choices.map { it.title })
        assertEquals(listOf(ReportDestination.Relay("old")), list[1].choices)
        assertEquals(listOf(ReportDestination.Relay("one")), list[2].choices)
    }

    @Test
    fun receiptDecodesReplays() {
        val r = ReportReceipt.decode("""{"id":"c3a1f7d2-9e44-4b61-a2f8-0d5e6f7a8b90","number":7,"status":"new","deliveries":[{"adapter":"inbox","state":"delivered"}],"replayed":true}""")
        assertNotNull(r)
        assertTrue(r!!.replayed)
        assertNull(r.primaryUrl)
        assertNull(ReportReceipt.decode("""{"number":7}"""))
    }
}

class ProductOrderTests {
    @Test
    fun recentProductsComeFirst() {
        val products = listOf("zeta", "alpha", "menagerie", "demo").map { ProductAccess(it) }
        assertEquals(listOf("demo", "menagerie", "alpha", "zeta"), ProductOrder.sort(products, listOf("demo", "gone", "menagerie")).map { it.name })
        assertEquals(listOf("menagerie", "demo"), ProductOrder.remember(listOf("demo", "menagerie"), "menagerie"))
        assertEquals(2, ProductOrder.remember(listOf("a", "b", "c"), "d", keep = 2).size)
    }
}
