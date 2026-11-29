package com.artifact.feedbackkit

import java.util.UUID

/** A report ready to send: what `POST /v1/reports` takes. */
data class FeedbackReport(
    val message: String,
    val comments: List<FeedbackComment> = emptyList(),
    /** Sends `review=1` with `pins`, as the web sheet does in pin mode or with any comment. */
    val review: Boolean = false,
    val image: FeedbackImage? = null,
    val meta: FeedbackMeta = FeedbackMeta(),
) {
    /** Checks the report against the relay's rules and builds its form. Throws [FeedbackError]. */
    fun form(product: String, boundary: String = "FeedbackKit-${UUID.randomUUID().toString().uppercase()}"): MultipartForm {
        val message = jsTrim(message)
        if (message.length > FeedbackLimits.MAX_MESSAGE_CHARACTERS) {
            throw FeedbackError.InvalidReport("The message must be up to ${FeedbackLimits.MAX_MESSAGE_CHARACTERS} characters.")
        }
        val comments = CommentRules.validate(comments)
            ?: throw FeedbackError.InvalidReport("Use up to ${FeedbackLimits.MAX_COMMENTS} comments with ${FeedbackLimits.MAX_COMMENT_CHARACTERS} characters in total.")
        if (message.isEmpty() && comments.isEmpty()) {
            throw FeedbackError.InvalidReport(if (image == null) "Write a message first." else "Tap the screenshot to comment, or write a message.")
        }
        val pinReview = image != null && (review || comments.isNotEmpty())
        if (comments.isNotEmpty() && image == null) {
            throw FeedbackError.InvalidReport("The screenshot could not be saved. Retry to keep the comment locations.")
        }
        if (image != null && image.data.size > FeedbackLimits.MAX_IMAGE_BYTES) throw FeedbackError.ImageTooLarge
        val form = MultipartForm(boundary)
        form.add("product", product)
        form.add("message", message)
        form.add("meta", meta.json)
        if (pinReview) {
            form.add("review", "1")
            form.add("pins", CommentRules.json(comments))
        }
        image?.let { form.add("image", it.filename, it.mimeType, it.data) }
        return form
    }
}
