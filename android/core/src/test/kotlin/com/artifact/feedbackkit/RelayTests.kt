package com.artifact.feedbackkit

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import org.junit.jupiter.api.assertThrows

/** A transport that answers from a script and records what was sent. */
class StubTransport(replies: List<Reply>) : FeedbackTransport {
    data class Reply(val status: Int, val body: String, val headers: Map<String, String> = emptyMap())

    private val replies = replies.toMutableList()
    val sent = mutableListOf<FeedbackRequest>()

    override suspend fun send(request: FeedbackRequest): FeedbackResponse {
        val reply = synchronized(this) {
            sent += request
            if (replies.isEmpty()) Reply(500, "{}") else replies.removeAt(0)
        }
        return FeedbackResponse(reply.status, reply.body.toByteArray(), reply.headers)
    }
}

const val RELAY_URL = "http://127.0.0.1:5184"

class RelayTests {
    @Test
    fun sendsAReportWithTheTokenAndNoOrigin() = runTest {
        val stub = StubTransport(listOf(StubTransport.Reply(201, """{"issue":"https://github.com/arfct/menagerie/issues/9","number":9,"title":"Hi","as":"sender","screenshot":"attachment"}""")))
        val relay = FeedbackRelay("menagerie", RELAY_URL, stub)
        val receipt = relay.send(FeedbackReport("Hi", meta = FeedbackMeta(mapOf("platform" to "Android"))), token = "t0ken")
        assertEquals(9, receipt.number)
        assertEquals("sender", receipt.filer)
        val request = stub.sent.first()
        assertEquals("http://127.0.0.1:5184/v1/reports", request.url)
        assertEquals("POST", request.method)
        assertEquals("token t0ken", request.header("Authorization"))
        assertNull(request.header("Origin"))
        val boundary = request.header("Content-Type")!!.split("=").last()
        val parts = MultipartForm.decode(request.body!!, boundary)
        assertEquals(listOf("product", "message", "meta"), parts.map { it.name })
        assertEquals("""{"platform":"Android"}""", parts[2].text)
    }

    @Test
    fun mapsAnInvalidToken() = runTest {
        val stub = StubTransport(listOf(StubTransport.Reply(401, """{"error":"invalid_token","message":"GitHub rejected the token."}""")))
        val relay = FeedbackRelay("menagerie", RELAY_URL, stub)
        val e = assertThrows<FeedbackError> { relay.send(FeedbackReport("Hi"), token = "old") }
        assertEquals(FeedbackError.InvalidToken, e)
    }

    @Test
    fun mapsRateLimitsWithRetryAfter() = runTest {
        val stub = StubTransport(listOf(StubTransport.Reply(429, """{"error":"rate_limited","message":"Too many reports."}""", mapOf("Retry-After" to "120"))))
        val relay = FeedbackRelay("menagerie", RELAY_URL, stub)
        assertEquals(FeedbackError.RateLimited(120), assertThrows<FeedbackError> { relay.send(FeedbackReport("Hi")) })
    }

    @Test
    fun mapsOtherRefusalsAndNonJSON() = runTest {
        val stub = StubTransport(listOf(
            StubTransport.Reply(400, """{"error":"unknown_product","message":"Unknown product."}"""),
            StubTransport.Reply(502, "<html>Bad gateway</html>"),
        ))
        val relay = FeedbackRelay("nope", RELAY_URL, stub)
        assertEquals(FeedbackError.Rejected(400, "unknown_product", "Unknown product."), assertThrows<FeedbackError> { relay.send(FeedbackReport("Hi")) })
        assertEquals(FeedbackError.BadResponse(502), assertThrows<FeedbackError> { relay.send(FeedbackReport("Hi")) })
    }

    @Test
    fun mapsTransportFailuresToNetwork() = runTest {
        val relay = FeedbackRelay("m", RELAY_URL) { throw java.io.IOException("Connection refused") }
        assertEquals(FeedbackError.Network("Connection refused"), assertThrows<FeedbackError> { relay.send(FeedbackReport("Hi")) })
    }

    @Test
    fun refusesReportsTheRelayWouldRefuseBeforeSending() = runTest {
        val stub = StubTransport(emptyList())
        val relay = FeedbackRelay("menagerie", RELAY_URL, stub)
        assertThrows<FeedbackError> { relay.send(FeedbackReport("  ")) }
        val many = List(21) { FeedbackComment(0.5, 0.5, text = "x") }
        assertThrows<FeedbackError> {
            relay.send(FeedbackReport("", many, review = true, image = FeedbackImage(byteArrayOf(0x89.toByte(), 0x50), "image/png")))
        }
        assertThrows<FeedbackError> { relay.send(FeedbackReport("", listOf(FeedbackComment(0.5, 0.5, text = "No image")))) }
        val big = FeedbackImage(ByteArray(FeedbackLimits.MAX_IMAGE_BYTES + 1), "image/png")
        assertEquals(FeedbackError.ImageTooLarge, assertThrows<FeedbackError> { relay.send(FeedbackReport("Hi", image = big)) })
        assertTrue(stub.sent.isEmpty())
    }

    @Test
    fun readsSettingsWithDefaults() = runTest {
        val stub = StubTransport(listOf(
            StubTransport.Reply(200, """{"reviewMode":"markup","webReview":false}"""),
            StubTransport.Reply(200, """{"reviewMode":"something-new"}"""),
        ))
        val relay = FeedbackRelay("menagerie", RELAY_URL, stub)
        assertEquals(FeedbackSettings(FeedbackReviewMode.Markup, webReview = false, autoCreateIssues = null), relay.settings())
        assertEquals(FeedbackReviewMode.Pins, relay.settings().reviewMode)
        assertEquals("http://127.0.0.1:5184/v1/settings?product=menagerie", stub.sent.first().url)
    }

    @Test
    fun readsTheDestination() = runTest {
        val stub = StubTransport(listOf(
            StubTransport.Reply(200, """{"reviewMode":"pins","destination":"inbox"}"""),
            StubTransport.Reply(200, """{"reviewMode":"pins"}"""),
            StubTransport.Reply(200, """{"destination":"somewhere-else"}"""),
        ))
        val relay = FeedbackRelay("menagerie", RELAY_URL, stub)
        assertEquals(FeedbackDestination.Inbox, relay.settings().destination)
        assertEquals(FeedbackDestination.GitHub, relay.settings().destination)
        assertEquals(FeedbackDestination.GitHub, relay.settings().destination)
    }

    @Test
    fun aReceiptWithoutAnIssueIsInboxOnly() {
        val filed = FeedbackReceipt.decode("""{"issue":"https://github.com/o/r/issues/9","number":9,"as":"relay"}""")!!
        assertEquals("https://github.com/o/r/issues/9", filed.issue)
        assertEquals(false, filed.isInbox)
        assertNull(filed.entry)
        assertNull(FeedbackReceipt.decode("""{"number":9,"as":"relay"}"""))
        assertNull(FeedbackReceipt.decode("not json"))
    }

    @Test
    fun whoamiSendsTheToken() = runTest {
        val stub = StubTransport(listOf(StubTransport.Reply(200, """{"login":"octocat","canWrite":true}""")))
        val relay = FeedbackRelay("menagerie", RELAY_URL, stub)
        assertEquals(FeedbackIdentity("octocat", true), relay.whoami("abc"))
        assertEquals("token abc", stub.sent.first().header("Authorization"))
        assertTrue(stub.sent.first().url.endsWith("?product=menagerie"))
    }

    @Test
    fun keepsABasePath() {
        val relay = FeedbackRelay("a b", "https://relay.example.test/feedback/", StubTransport(emptyList()))
        assertEquals("https://relay.example.test/feedback/v1/settings?product=a%20b", relay.url("/v1/settings", mapOf("product" to "a b")))
    }
}

/** Records the sleeps the sign-in asks for, without waiting. */
class FakeClock {
    val sleeps = mutableListOf<Int>()
    private var offset = 0L
    fun sleep(seconds: Int) {
        sleeps += seconds
        offset += seconds * 1000L
    }
    fun now() = offset
}

class DeviceFlowTests {
    @Test
    fun startsTheFlow() = runTest {
        val stub = StubTransport(listOf(StubTransport.Reply(200, """{"device_code":"dc","user_code":"WDJB-MJHT","verification_uri":"https://github.com/login/device","expires_in":900,"interval":5}""")))
        val relay = FeedbackRelay("menagerie", RELAY_URL, stub)
        val code = relay.startDeviceFlow()
        assertEquals("WDJB-MJHT", code.userCode)
        assertEquals(5, code.interval)
        assertEquals("POST", stub.sent.first().method)
        assertEquals("$RELAY_URL/v1/auth/device", stub.sent.first().url)
    }

    @Test
    fun pollsAtTheIntervalAndSlowsDown() = runTest {
        val stub = StubTransport(listOf(
            StubTransport.Reply(200, """{"error":"authorization_pending"}"""),
            StubTransport.Reply(200, """{"error":"slow_down","interval":10}"""),
            StubTransport.Reply(200, """{"error":"slow_down"}"""),
            StubTransport.Reply(200, """{"access_token":"gho_x","token_type":"bearer","scope":""}"""),
        ))
        val relay = FeedbackRelay("menagerie", RELAY_URL, stub)
        val clock = FakeClock()
        val signIn = FeedbackDeviceSignIn(relay, sleep = { clock.sleep(it) }, now = { clock.now() })
        val token = signIn.waitForToken(FeedbackDeviceCode("dc", "C", "u", interval = 5, expiresIn = 900))
        assertEquals("gho_x", token)
        assertEquals(listOf(5, 5, 10, 15), clock.sleeps)
        val body = Json.parseToJsonElement(stub.sent.first().body!!.toString(Charsets.UTF_8)).jsonObject
        assertEquals("dc", body.getValue("device_code").jsonPrimitive.content)
        assertEquals(1, body.size)
        assertEquals("$RELAY_URL/v1/auth/device/poll", stub.sent.first().url)
    }

    @Test
    fun stopsWhenTheCodeExpiresOrIsDenied() = runTest {
        val code = FeedbackDeviceCode("dc", "C", "u", interval = 5, expiresIn = 900)
        for (body in listOf("""{"error":"expired_token"}""", """{"error":"access_denied"}""", """{"error":"authorization_pending"}""")) {
            val relay = FeedbackRelay("m", RELAY_URL, StubTransport(List(400) { StubTransport.Reply(200, body) }))
            val clock = FakeClock()
            val signIn = FeedbackDeviceSignIn(relay, sleep = { clock.sleep(it) }, now = { clock.now() })
            assertTrue(assertThrows<FeedbackError> { signIn.waitForToken(code) } is FeedbackError.SignInFailed)
        }
    }
}

class TokenStoreTests {
    @Test
    fun memoryStoreKeepsAndClears() {
        val store = MemoryTokenStore()
        assertNull(store.token())
        store.save("t", "octocat")
        assertEquals("t", store.token())
        assertEquals("octocat", store.login())
        store.clear()
        assertNull(store.token())
    }

    @Test
    fun storeNameIsScopedToTheRelay() {
        assertEquals("com.artifact.feedback.token.feedback.artifact.com", TokenScope.name("https://feedback.artifact.com"))
        assertEquals("com.artifact.feedback.token.127.0.0.1:5184", TokenScope.name(RELAY_URL))
    }
}
