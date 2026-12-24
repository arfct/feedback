package com.artifact.revisionkit.v2

import com.artifact.revisionkit.FeedbackError

/**
 * The schema's rules and Settled 5's limits, checked before a report is sent,
 * so the client never posts an envelope the relay refuses with `invalid_envelope`.
 */
object EnvelopeRules {
    const val MAX_MESSAGE = 5000
    const val MAX_ATTACHMENTS = 12
    const val MAX_SCREENSHOTS = 5
    const val MAX_ANNOTATIONS = 20
    const val MAX_ANNOTATION_TEXT = 3000
    const val MAX_IMAGE_BYTES = 10 * 1024 * 1024
    const val MAX_REQUEST_BYTES = 25 * 1024 * 1024

    private val ID = Regex("^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
    private val PRODUCT = Regex("^[a-z0-9][a-z0-9_-]{0,63}$")
    private val REF = Regex("^[a-z][a-z0-9-]{0,31}$")
    private val DESTINATION = Regex("^[a-z][a-z0-9_-]{0,31}$")
    private val MEDIA_TYPE = Regex("^[a-z]+/[A-Za-z0-9.+-]+$")

    /** The first rule [envelope] breaks, as a JSON pointer and a sentence; null when it keeps them all. */
    fun problem(envelope: ReportEnvelope): Pair<String, String>? {
        if (!ID.matches(envelope.id)) return "/id" to "The report id must be a lowercase UUID."
        if (!PRODUCT.matches(envelope.product)) return "/product" to "The product name is not valid."
        val destination = envelope.routing?.destination
        if (destination != null && !DESTINATION.matches(destination)) return "/routing/destination" to "The destination name is not valid."
        val message = envelope.message
        if (message != null && message.length > MAX_MESSAGE) return "/message" to "The message must be up to $MAX_MESSAGE characters."
        val c = envelope.client
        if (c.name.isEmpty() || c.name.length > 64 || c.version.length > 32) return "/client" to "The client name or version is not valid."
        val hasContent = !message.isNullOrEmpty() || envelope.annotations.isNotEmpty() || envelope.attachments.isNotEmpty()
        if (!hasContent) return "" to "Write a message, comment on a screenshot, or attach one."
        if ((c.kind == ClientKind.System || c.kind == ClientKind.Extension) && envelope.context?.surface == null) {
            return "/context/surface" to "A ${c.kind.raw} client must say what surface it captured."
        }
        val attachments = envelope.attachments
        if (attachments.size > MAX_ATTACHMENTS) return "/attachments" to "Up to $MAX_ATTACHMENTS attachments per report."
        if (attachments.count { it.type == AttachmentType.Screenshot } > MAX_SCREENSHOTS) {
            return "/attachments" to "Up to $MAX_SCREENSHOTS screenshots per report."
        }
        val ids = HashSet<String>()
        attachments.forEachIndexed { i, a ->
            if (!REF.matches(a.id) || !ids.add(a.id)) return "/attachments/$i/id" to "Attachment ids must be unique and lowercase."
            if (!MEDIA_TYPE.matches(a.mediaType)) return "/attachments/$i/mediaType" to "The media type is not valid."
            if (a.type == AttachmentType.Video) return "/attachments/$i/type" to "Video attachments are not accepted yet."
            val bytes = a.bytes
            if (bytes != null && bytes < 1) return "/attachments/$i/bytes" to "An attachment cannot be empty."
            if (bytes != null && bytes > limit(a.type)) return "/attachments/$i/bytes" to "The ${a.type.raw} is too large to send."
        }
        if (envelope.annotations.size > MAX_ANNOTATIONS) return "/annotations" to "Up to $MAX_ANNOTATIONS comments per report."
        var text = 0
        envelope.annotations.forEachIndexed { i, a ->
            if (a.attachment !in ids) return "/annotations/$i/attachment" to "A comment is on a screenshot that isn't attached."
            if (a.x !in 0.0..1.0 || a.y !in 0.0..1.0) return "/annotations/$i" to "A comment is outside its screenshot."
            val w = a.w
            val h = a.h
            if ((w != null && (w <= 0 || w > 1)) || (h != null && (h <= 0 || h > 1))) return "/annotations/$i" to "A comment's region is not valid."
            text += a.text?.length ?: 0
        }
        if (text > MAX_ANNOTATION_TEXT) return "/annotations" to "Up to $MAX_ANNOTATION_TEXT characters of comments per report."
        return null
    }

    /** Throws [FeedbackError.InvalidReport] when [envelope] breaks a rule. */
    fun check(envelope: ReportEnvelope) {
        problem(envelope)?.let { (_, reason) -> throw FeedbackError.InvalidReport(reason) }
    }

    fun limit(type: AttachmentType): Int = when (type) {
        AttachmentType.Log, AttachmentType.Har, AttachmentType.Hierarchy -> 1024 * 1024
        else -> MAX_IMAGE_BYTES
    }
}
