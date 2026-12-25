package com.artifact.revisionkit

import kotlinx.coroutines.test.runTest
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test

class BrowserSignInTests {
    @Test
    fun startsWithAChallenge() {
        // The verifier and challenge from RFC 7636, appendix B.
        val request = FeedbackBrowserRequest("com.example.app", "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")
        val url = request.startUrl(FeedbackRelay("app:com.example.app", RELAY_URL, StubTransport(emptyList())))
        assertEquals(
            "$RELAY_URL/v1/auth/start?challenge=E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM&product=app%3Acom.example.app&return=revision.com.example.app%3A%2F%2Fsignin",
            url,
        )
    }

    @Test
    fun leavesNamesABrowserWouldChangeToGitHubsCode() {
        assertTrue(FeedbackBrowserRequest.supports("com.example.app2"))
        assertFalse(FeedbackBrowserRequest.supports("com.example.my_app"))
        assertFalse(FeedbackBrowserRequest.supports("com.example.MyApp"))
    }

    @Test
    fun asksTheRelayFirstAndTakesSilenceAsNo() = runTest {
        val stub = StubTransport(listOf(StubTransport.Reply(200, """{"appSignIn":true}"""), StubTransport.Reply(200, "{}"), StubTransport.Reply(404, "{}")))
        val relay = FeedbackRelay("p", RELAY_URL, stub)
        assertTrue(relay.offersBrowserSignIn("a"))
        assertFalse(relay.offersBrowserSignIn("a"))
        assertFalse(relay.offersBrowserSignIn("a"))
    }

    @Test
    fun exchangesTheCodeAndEndsOnlyRelaySignIns() = runTest {
        val stub = StubTransport(listOf(StubTransport.Reply(200, """{"token":"rvs_x","login":"ada"}"""), StubTransport.Reply(204, "")))
        val relay = FeedbackRelay("p", RELAY_URL, stub)
        assertEquals("rvs_x" to "ada", relay.exchangeCode("c", "v"))
        assertEquals("""{"code":"c","verifier":"v"}""", stub.sent.first().body!!.decodeToString())
        relay.endSignIn("gho_x")
        assertEquals(1, stub.sent.size)
        relay.endSignIn("rvs_x")
        assertTrue(stub.sent.last().url.endsWith("/v1/auth/signout"))
    }
}
