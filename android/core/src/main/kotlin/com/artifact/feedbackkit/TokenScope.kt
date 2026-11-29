package com.artifact.feedbackkit

import java.net.URI

/** The token is kept per relay host, as the iOS Keychain item's service name is. */
object TokenScope {
    fun name(relay: String): String {
        val uri = runCatching { URI(relay) }.getOrNull()
        val host = uri?.host ?: "relay"
        val port = uri?.port?.takeIf { it >= 0 }?.let { ":$it" } ?: ""
        return "com.artifact.feedback.token.$host$port"
    }
}
