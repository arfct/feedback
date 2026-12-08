package com.artifact.feedbackkit

import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.TimeZone
import java.util.UUID

/** Where and when a screenshot was taken: one entry of the `shots` field. */
data class FeedbackShot(
    /** `Feedback.route` when it was captured, such as `/settings`. */
    val route: String? = null,
    /** Milliseconds since the epoch. */
    val capturedAt: Long? = null,
)

/** A report ready to send: what `POST /v1/reports` takes. */
data class FeedbackReport(
    val message: String,
    /** Each comment's `image` names its screenshot in [images]. */
    val comments: List<FeedbackComment> = emptyList(),
    /** Sends `review=1` with `pins`, as the web sheet does in pin mode or with any comment. */
    val review: Boolean = false,
    /** The screenshots, sent as one `image` field each, in order. */
    val images: List<FeedbackImage> = emptyList(),
    val meta: FeedbackMeta = FeedbackMeta(),
    /** One per image, sent as `shots`; empty sends no `shots` field. */
    val shots: List<FeedbackShot> = emptyList(),
) {
    /** A one-screenshot report. */
    constructor(
        message: String,
        comments: List<FeedbackComment> = emptyList(),
        review: Boolean = false,
        image: FeedbackImage?,
        meta: FeedbackMeta = FeedbackMeta(),
    ) : this(message, comments, review, listOfNotNull(image), meta)

    /** The first screenshot. */
    val image: FeedbackImage? get() = images.firstOrNull()

    /**
     * Checks the report against the relay's rules and builds its form: `product`, `message`, `meta`,
     * `review` and `pins`, `shots`, then `image` once per screenshot. Throws [FeedbackError].
     */
    fun form(product: String, boundary: String = "FeedbackKit-${UUID.randomUUID().toString().uppercase()}"): MultipartForm {
        val message = jsTrim(message)
        if (message.length > FeedbackLimits.MAX_MESSAGE_CHARACTERS) {
            throw FeedbackError.InvalidReport("The message must be up to ${FeedbackLimits.MAX_MESSAGE_CHARACTERS} characters.")
        }
        if (images.size > FeedbackLimits.MAX_SCREENSHOTS) {
            throw FeedbackError.InvalidReport("Up to ${FeedbackLimits.MAX_SCREENSHOTS} screenshots per report.")
        }
        val comments = CommentRules.validate(comments)
            ?: throw FeedbackError.InvalidReport("Up to ${FeedbackLimits.MAX_COMMENTS} comments per report, ${FeedbackLimits.MAX_COMMENT_CHARACTERS} characters in total.")
        if (message.isEmpty() && comments.isEmpty()) {
            throw FeedbackError.InvalidReport(if (images.isEmpty()) "Write a message first." else "Tap the screenshot to comment, or write a message.")
        }
        val pinReview = images.isNotEmpty() && (review || comments.isNotEmpty())
        if (comments.isNotEmpty() && (images.isEmpty() || comments.any { (it.image ?: 0) >= images.size })) {
            throw FeedbackError.InvalidReport("The screenshot could not be saved. Retry to keep the comment locations.")
        }
        val limit = FeedbackLimits.imageBytes(images.size)
        if (images.any { it.data.size > limit }) throw FeedbackError.ImageTooLarge
        val form = MultipartForm(boundary)
        form.add("product", product)
        form.add("message", message)
        form.add("meta", meta.json)
        if (pinReview) {
            form.add("review", "1")
            form.add("pins", CommentRules.json(comments))
        }
        if (shots.isNotEmpty() && images.isNotEmpty()) form.add("shots", shotsJson(shots))
        for (image in images) form.add("image", image.filename, image.mimeType, image.data)
        return form
    }

    companion object {
        /** The `shots` field: `[{"capturedAt":"2026-12-07T18:00:00.000Z","route":"/settings"}]`. */
        fun shotsJson(shots: List<FeedbackShot>): String = shots.joinToString(",", "[", "]") { shot ->
            val map = linkedMapOf<String, Any>()
            shot.route?.let { map["route"] = it }
            shot.capturedAt?.let { map["capturedAt"] = iso8601(it) }
            JsonText.sortedObject(map)
        }

        /** ISO 8601 in UTC with milliseconds, as JavaScript's `toISOString`. */
        fun iso8601(millis: Long): String =
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.format(Date(millis))

        /** Reads [iso8601]'s format back; null when it isn't one. */
        fun parseIso8601(text: String): Long? = try {
            SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US).apply { timeZone = TimeZone.getTimeZone("UTC") }.parse(text)?.time
        } catch (_: Exception) {
            null
        }
    }
}
