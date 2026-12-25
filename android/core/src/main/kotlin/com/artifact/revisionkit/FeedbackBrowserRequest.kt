package com.artifact.revisionkit

import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/** The PKCE pair and URLs of one browser sign-in. */
class FeedbackBrowserRequest(val app: String, val verifier: String = random()) {
    val returnUrl: String get() = "revision.$app://signin"

    fun startUrl(relay: FeedbackRelay): String {
        val challenge = encode(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()))
        return relay.url("/v1/auth/start", mapOf("product" to relay.product, "return" to returnUrl, "challenge" to challenge))
    }

    companion object {
        /** Browsers lowercase a URL's scheme and refuse `_`, so other package names use GitHub's code. */
        fun supports(app: String): Boolean = app.matches(Regex("[a-z0-9.]+"))

        private fun random() = encode(ByteArray(32).also { SecureRandom().nextBytes(it) })
        private fun encode(bytes: ByteArray) = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)
    }
}
