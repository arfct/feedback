package com.artifact.revision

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
class StubTransport(replies: List<Reply>) : RevisionTransport {
    data class Reply(val status: Int, val body: String, val headers: Map<String, String> = emptyMap())

    private val replies = replies.toMutableList()
    val sent = mutableListOf<RevisionRequest>()

    override suspend fun send(request: RevisionRequest): RevisionResponse {
        val reply = synchronized(this) {
            sent += request
            if (replies.isEmpty()) Reply(500, "{}") else replies.removeAt(0)
        }
        return RevisionResponse(reply.status, reply.body.toByteArray(), reply.headers)
    }
}

const val RELAY_URL = "http://127.0.0.1:5184"

class RelayTests {
    @Test
    fun sendsAReportWithTheTokenAndNoOrigin() = runTest {
        val stub = StubTransport(listOf(StubTransport.Reply(201, """{"issue":"https://github.com/arfct/menagerie/issues/9","number":9,"title":"Hi","as":"sender","screenshot":"attachment"}""")))
        val relay = RevisionRelay("menagerie", RELAY_URL, stub)
        val receipt = relay.send(RevisionReport("Hi", meta = RevisionMeta(mapOf("platform" to "Android"))), token = "t0ken")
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
        val relay = RevisionRelay("menagerie", RELAY_URL, stub)
        val e = assertThrows<RevisionError> { relay.send(RevisionReport("Hi"), token = "old") }
        assertEquals(RevisionError.InvalidToken, e)
    }

    @Test
    fun mapsRateLimitsWithRetryAfter() = runTest {
        val stub = StubTransport(listOf(StubTransport.Reply(429, """{"error":"rate_limited","message":"Too many reports."}""", mapOf("Retry-After" to "120"))))
        val relay = RevisionRelay("menagerie", RELAY_URL, stub)
        assertEquals(RevisionError.RateLimited(120), assertThrows<RevisionError> { relay.send(RevisionReport("Hi")) })
    }

    @Test
    fun mapsOtherRefusalsAndNonJSON() = runTest {
        val stub = StubTransport(listOf(
            StubTransport.Reply(400, """{"error":"unknown_product","message":"Unknown product."}"""),
            StubTransport.Reply(502, "<html>Bad gateway</html>"),
        ))
        val relay = RevisionRelay("nope", RELAY_URL, stub)
        assertEquals(RevisionError.Rejected(400, "unknown_product", "Unknown product."), assertThrows<RevisionError> { relay.send(RevisionReport("Hi")) })
        assertEquals(RevisionError.BadResponse(502), assertThrows<RevisionError> { relay.send(RevisionReport("Hi")) })
    }

    @Test
    fun mapsTransportFailuresToNetwork() = runTest {
        val relay = RevisionRelay("m", RELAY_URL) { throw java.io.IOException("Connection refused") }
        assertEquals(RevisionError.Network("Connection refused"), assertThrows<RevisionError> { relay.send(RevisionReport("Hi")) })
    }

    @Test
    fun refusesReportsTheRelayWouldRefuseBeforeSending() = runTest {
        val stub = StubTransport(emptyList())
        val relay = RevisionRelay("menagerie", RELAY_URL, stub)
        assertThrows<RevisionError> { relay.send(RevisionReport("  ")) }
        val many = List(21) { RevisionComment(0.5, 0.5, text = "x") }
        assertThrows<RevisionError> {
            relay.send(RevisionReport("", many, review = true, image = RevisionImage(byteArrayOf(0x89.toByte(), 0x50), "image/png")))
        }
        assertThrows<RevisionError> { relay.send(RevisionReport("", listOf(RevisionComment(0.5, 0.5, text = "No image")))) }
        val big = RevisionImage(ByteArray(RevisionLimits.MAX_IMAGE_BYTES + 1), "image/png")
        assertEquals(RevisionError.ImageTooLarge, assertThrows<RevisionError> { relay.send(RevisionReport("Hi", image = big)) })
        assertTrue(stub.sent.isEmpty())
    }

    @Test
    fun readsSettingsWithDefaults() = runTest {
        val stub = StubTransport(listOf(
            StubTransport.Reply(200, """{"reviewMode":"markup","webReview":false}"""),
            StubTransport.Reply(200, """{"reviewMode":"something-new"}"""),
        ))
        val relay = RevisionRelay("menagerie", RELAY_URL, stub)
        assertEquals(RevisionSettings(RevisionReviewMode.Markup, webReview = false, autoCreateIssues = null), relay.settings())
        assertEquals(RevisionReviewMode.Pins, relay.settings().reviewMode)
        assertEquals("http://127.0.0.1:5184/v1/settings?product=menagerie", stub.sent.first().url)
    }

    @Test
    fun readsTheDestination() = runTest {
        val stub = StubTransport(listOf(
            StubTransport.Reply(200, """{"reviewMode":"pins","destination":"inbox"}"""),
            StubTransport.Reply(200, """{"reviewMode":"pins"}"""),
            StubTransport.Reply(200, """{"destination":"somewhere-else"}"""),
        ))
        val relay = RevisionRelay("menagerie", RELAY_URL, stub)
        assertEquals(RevisionDestination.Inbox, relay.settings().destination)
        assertEquals(RevisionDestination.GitHub, relay.settings().destination)
        assertEquals(RevisionDestination.GitHub, relay.settings().destination)
    }

    @Test
    fun aReceiptWithoutAnIssueIsInboxOnly() {
        val filed = RevisionReceipt.decode("""{"issue":"https://github.com/o/r/issues/9","number":9,"as":"relay"}""")!!
        assertEquals("https://github.com/o/r/issues/9", filed.issue)
        assertEquals(false, filed.isInbox)
        assertNull(filed.entry)
        assertNull(RevisionReceipt.decode("""{"number":9,"as":"relay"}"""))
        assertNull(RevisionReceipt.decode("not json"))
    }

    @Test
    fun whoamiSendsTheToken() = runTest {
        val stub = StubTransport(listOf(StubTransport.Reply(200, """{"login":"octocat","canWrite":true}""")))
        val relay = RevisionRelay("menagerie", RELAY_URL, stub)
        assertEquals(RevisionIdentity("octocat", true), relay.whoami("abc"))
        assertEquals("token abc", stub.sent.first().header("Authorization"))
        assertTrue(stub.sent.first().url.endsWith("?product=menagerie"))
    }

    @Test
    fun keepsABasePath() {
        val relay = RevisionRelay("a b", "https://relay.example.test/feedback/", StubTransport(emptyList()))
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
        val relay = RevisionRelay("menagerie", RELAY_URL, stub)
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
        val relay = RevisionRelay("menagerie", RELAY_URL, stub)
        val clock = FakeClock()
        val signIn = RevisionDeviceSignIn(relay, sleep = { clock.sleep(it) }, now = { clock.now() })
        val token = signIn.waitForToken(RevisionDeviceCode("dc", "C", "u", interval = 5, expiresIn = 900))
        assertEquals("gho_x", token)
        assertEquals(listOf(5, 5, 10, 15), clock.sleeps)
        val body = Json.parseToJsonElement(stub.sent.first().body!!.toString(Charsets.UTF_8)).jsonObject
        assertEquals("dc", body.getValue("device_code").jsonPrimitive.content)
        assertEquals(1, body.size)
        assertEquals("$RELAY_URL/v1/auth/device/poll", stub.sent.first().url)
    }

    @Test
    fun stopsWhenTheCodeExpiresOrIsDenied() = runTest {
        val code = RevisionDeviceCode("dc", "C", "u", interval = 5, expiresIn = 900)
        for (body in listOf("""{"error":"expired_token"}""", """{"error":"access_denied"}""", """{"error":"authorization_pending"}""")) {
            val relay = RevisionRelay("m", RELAY_URL, StubTransport(List(400) { StubTransport.Reply(200, body) }))
            val clock = FakeClock()
            val signIn = RevisionDeviceSignIn(relay, sleep = { clock.sleep(it) }, now = { clock.now() })
            assertTrue(assertThrows<RevisionError> { signIn.waitForToken(code) } is RevisionError.SignInFailed)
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
        assertEquals("com.artifact.revision.token.feedback.artifact.com", TokenScope.name("https://feedback.artifact.com"))
        assertEquals("com.artifact.revision.token.127.0.0.1:5184", TokenScope.name(RELAY_URL))
    }

    @Test
    fun relayUrlComesFromConfigOrNowhere() {
        assertEquals("https://review.example.com", RevisionRelay.urlOrNull(" https://review.example.com "))
        assertEquals("http://127.0.0.1:8787", RevisionRelay.urlOrNull("http://127.0.0.1:8787"))
        for (text in listOf(null, "", "review.example.com", "ftp://review.example.com", "https://", "\${revisionRelay}")) {
            assertEquals(null, RevisionRelay.urlOrNull(text), "$text")
        }
    }
}
