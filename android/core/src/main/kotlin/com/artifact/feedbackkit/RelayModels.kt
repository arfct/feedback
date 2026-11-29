package com.artifact.feedbackkit

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** Which tool the sheet opens on, from `GET /v1/settings`. */
enum class FeedbackReviewMode(val raw: String) {
    /** Tap to comment on a point, drag to comment on a region (the default). */
    Pins("pins"),
    /** The classic drawing sheet: it opens on the pen. */
    Markup("markup"),
}

data class FeedbackSettings(val reviewMode: FeedbackReviewMode, val webReview: Boolean, val autoCreateIssues: Boolean?) {
    companion object {
        val DEFAULT = FeedbackSettings(FeedbackReviewMode.Pins, webReview = true, autoCreateIssues = null)

        internal fun from(obj: JsonObject): FeedbackSettings {
            val mode = FeedbackReviewMode.entries.firstOrNull { it.raw == JsonText.string(obj["reviewMode"]) } ?: FeedbackReviewMode.Pins
            return FeedbackSettings(mode, bool(obj["webReview"]) ?: true, bool(obj["autoCreateIssues"]))
        }
    }
}

internal fun bool(value: Any?): Boolean? = (value as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

/** What `POST /v1/reports` answers with `201`. */
data class FeedbackReceipt(
    val issue: String,
    val number: Int,
    val title: String? = null,
    /** `"sender"`, `"relay"` (formerly `"artifact-feedback"`), or `"local"` from the disk server. */
    val filer: String,
    val screenshot: String? = null,
    val review: String? = null,
) {
    val isLocal: Boolean get() = filer == "local"

    companion object {
        internal fun from(obj: JsonObject): FeedbackReceipt? {
            val issue = JsonText.string(obj["issue"]) ?: return null
            val number = JsonText.number(obj["number"])?.toInt() ?: return null
            val filer = JsonText.string(obj["as"]) ?: return null
            return FeedbackReceipt(issue, number, JsonText.string(obj["title"]), filer, JsonText.string(obj["screenshot"]), JsonText.string(obj["review"]))
        }
    }
}

/** GitHub's device-code answer, passed through by `POST /v1/auth/device`. */
data class FeedbackDeviceCode(
    val deviceCode: String,
    val userCode: String,
    val verificationUri: String = "https://github.com/login/device",
    val interval: Int = 5,
    val expiresIn: Int = 900,
) {
    companion object {
        internal fun from(obj: JsonObject): FeedbackDeviceCode? {
            val device = JsonText.string(obj["device_code"]) ?: return null
            val user = JsonText.string(obj["user_code"]) ?: return null
            return FeedbackDeviceCode(
                device, user,
                JsonText.string(obj["verification_uri"]) ?: "https://github.com/login/device",
                JsonText.number(obj["interval"])?.toInt() ?: 5,
                JsonText.number(obj["expires_in"])?.toInt() ?: 900,
            )
        }
    }
}

/** One poll of the device grant. */
sealed interface FeedbackDevicePoll {
    data class Token(val token: String) : FeedbackDevicePoll
    data object Pending : FeedbackDevicePoll
    /** GitHub asks for a longer interval; it may name the new one. */
    data class SlowDown(val interval: Int?) : FeedbackDevicePoll
    data object Expired : FeedbackDevicePoll
    data object Denied : FeedbackDevicePoll
}

data class FeedbackIdentity(val login: String, val canWrite: Boolean)

sealed class FeedbackError(message: String) : Exception(message) {
    /** The text the sheet shows. */
    val description: String get() = message ?: ""

    /** GitHub refused the sender's token (`401 invalid_token`): sign out and offer to send without it. */
    data object InvalidToken : FeedbackError("Your GitHub sign-in expired. Sign in again, or send without it.")
    /** `429`: this address sent 10 reports in 10 minutes. */
    data class RateLimited(val retryAfter: Int?) : FeedbackError(
        if (retryAfter != null) "Too many reports from this device. Try again in $retryAfter seconds." else "Too many reports from this device. Try again later.",
    )
    /** Any other refusal, with the relay's error code and message. */
    data class Rejected(val status: Int, val code: String?, val relayMessage: String?) : FeedbackError(relayMessage ?: "The feedback wasn't sent. Try again.")
    /** The relay answered with something that isn't the expected JSON. */
    data class BadResponse(val status: Int) : FeedbackError("The feedback wasn't sent. Try again.")
    data class Network(val detail: String) : FeedbackError("The feedback wasn't sent. Check the connection and try again.")
    /** The report would be refused before it's sent (too many comments, no message). */
    data class InvalidReport(val reason: String) : FeedbackError(reason)
    data object ImageTooLarge : FeedbackError("The screenshot is too large to send.")
    data class SignInFailed(val reason: String) : FeedbackError(reason)
}
