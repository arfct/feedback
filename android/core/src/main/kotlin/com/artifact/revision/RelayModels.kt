package com.artifact.revision

import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull

/** Which tool the sheet opens on, from `GET /v1/settings`. */
enum class RevisionReviewMode(val raw: String) {
    /** Tap to comment on a point, drag to comment on a region (the default). */
    Pins("pins"),
    /** The classic drawing sheet: it opens on the pen. */
    Markup("markup"),
}

/** Where the relay puts a report, from `GET /v1/settings`. */
enum class RevisionDestination(val raw: String) {
    /** Filed as a GitHub issue on arrival (the default). */
    GitHub("github"),
    /** Kept in the relay's inbox until someone on the team accepts it. */
    Inbox("inbox"),
}

data class RevisionSettings(
    val reviewMode: RevisionReviewMode,
    val webReview: Boolean,
    val autoCreateIssues: Boolean?,
    /** `"github"` when the relay doesn't say, as on relays from before the inbox. */
    val destination: RevisionDestination = RevisionDestination.GitHub,
    /**
     * How many screenshots one report may carry. Null from a relay that takes one,
     * which keeps only the first `image` and files every comment on it.
     */
    val maxScreenshots: Int? = null,
) {
    companion object {
        val DEFAULT = RevisionSettings(RevisionReviewMode.Pins, webReview = true, autoCreateIssues = null)

        internal fun from(obj: JsonObject): RevisionSettings {
            val mode = RevisionReviewMode.entries.firstOrNull { it.raw == JsonText.string(obj["reviewMode"]) } ?: RevisionReviewMode.Pins
            val destination = RevisionDestination.entries.firstOrNull { it.raw == JsonText.string(obj["destination"]) } ?: RevisionDestination.GitHub
            val maxScreenshots = JsonText.number(obj["maxScreenshots"])?.toInt()?.takeIf { it >= 1 }
            return RevisionSettings(mode, bool(obj["webReview"]) ?: true, bool(obj["autoCreateIssues"]), destination, maxScreenshots)
        }
    }
}

internal fun bool(value: Any?): Boolean? = (value as? JsonPrimitive)?.takeIf { !it.isString }?.booleanOrNull

/**
 * What `POST /v1/reports` answers with `201`. An inbox receipt (`"as": "inbox"`) has no
 * `issue` yet: `number` is the product's inbox report number and `entry` the entry's id.
 */
data class RevisionReceipt(
    /** The issue's URL. Null only for an inbox receipt. */
    val issue: String?,
    val number: Int,
    val title: String? = null,
    /** `"sender"`, `"relay"` (formerly `"artifact-feedback"`), `"local"` from the disk server, or `"inbox"`. */
    val filer: String,
    val screenshot: String? = null,
    val review: String? = null,
    /** The inbox entry's id, on an inbox receipt. */
    val entry: String? = null,
) {
    val isLocal: Boolean get() = filer == "local"
    val isInbox: Boolean get() = filer == "inbox"

    companion object {
        /** Decodes a receipt from the relay's JSON text, or null when it isn't one. */
        fun decode(text: String): RevisionReceipt? = (JsonText.parse(text) as? JsonObject)?.let(::from)

        internal fun from(obj: JsonObject): RevisionReceipt? {
            val number = JsonText.number(obj["number"])?.toInt() ?: return null
            val filer = JsonText.string(obj["as"]) ?: return null
            val issue = JsonText.string(obj["issue"])
            // Every receipt but an inbox one links its issue.
            if (issue == null && filer != "inbox") return null
            return RevisionReceipt(
                issue, number, JsonText.string(obj["title"]), filer,
                JsonText.string(obj["screenshot"]), JsonText.string(obj["review"]), JsonText.string(obj["entry"]),
            )
        }
    }
}

/** Sheet copy that changes with the relay's answers, kept here so each line is one edit. */
object RevisionCopy {
    /**
     * The sent screen for an inbox receipt. A signed-in sender is mentioned in the issue if the
     * team accepts the report; an anonymous sender hears nothing further, so the line says nothing more.
     */
    fun inboxSent(number: Int, signedIn: Boolean): String =
        if (signedIn) "Report $number. If it becomes an issue, you are mentioned there." else "Report $number."
}

/** GitHub's device-code answer, passed through by `POST /v1/auth/device`. */
data class RevisionDeviceCode(
    val deviceCode: String,
    val userCode: String,
    val verificationUri: String = "https://github.com/login/device",
    val interval: Int = 5,
    val expiresIn: Int = 900,
) {
    companion object {
        internal fun from(obj: JsonObject): RevisionDeviceCode? {
            val device = JsonText.string(obj["device_code"]) ?: return null
            val user = JsonText.string(obj["user_code"]) ?: return null
            return RevisionDeviceCode(
                device, user,
                JsonText.string(obj["verification_uri"]) ?: "https://github.com/login/device",
                JsonText.number(obj["interval"])?.toInt() ?: 5,
                JsonText.number(obj["expires_in"])?.toInt() ?: 900,
            )
        }
    }
}

/** One poll of the device grant. */
sealed interface RevisionDevicePoll {
    data class Token(val token: String) : RevisionDevicePoll
    data object Pending : RevisionDevicePoll
    /** GitHub asks for a longer interval; it may name the new one. */
    data class SlowDown(val interval: Int?) : RevisionDevicePoll
    data object Expired : RevisionDevicePoll
    data object Denied : RevisionDevicePoll
}

data class RevisionIdentity(val login: String, val canWrite: Boolean)

sealed class RevisionError(message: String) : Exception(message) {
    /** The text the sheet shows. */
    val description: String get() = message ?: ""

    /** GitHub refused the sender's token (`401 invalid_token`): sign out and offer to send without it. */
    data object InvalidToken : RevisionError("Your GitHub sign-in expired. Sign in again, or send without it.")
    /** `429`: this address sent 10 reports in 10 minutes. */
    data class RateLimited(val retryAfter: Int?) : RevisionError(
        if (retryAfter != null) "Too many reports from this device. Try again in $retryAfter seconds." else "Too many reports from this device. Try again later.",
    )
    /** Any other refusal, with the relay's error code and message. */
    data class Rejected(val status: Int, val code: String?, val relayMessage: String?) : RevisionError(relayMessage ?: "The feedback wasn't sent. Try again.")
    /** The relay answered with something that isn't the expected JSON. */
    data class BadResponse(val status: Int) : RevisionError("The feedback wasn't sent. Try again.")
    data class Network(val detail: String) : RevisionError("The feedback wasn't sent. Check the connection and try again.")
    /** The report would be refused before it's sent (too many comments, no message). */
    data class InvalidReport(val reason: String) : RevisionError(reason)
    data object ImageTooLarge : RevisionError("The screenshot is too large to send.")
    data class SignInFailed(val reason: String) : RevisionError(reason)
}
