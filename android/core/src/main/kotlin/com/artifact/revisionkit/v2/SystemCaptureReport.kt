package com.artifact.revisionkit.v2

import com.artifact.revisionkit.FeedbackComment
import java.time.Instant
import java.util.UUID

/** One encoded screenshot of a system capture report, as the sheet produced it. */
data class CapturedShot(
    val data: ByteArray,
    val mediaType: String,
    val width: Int,
    val height: Int,
    /** Whether pen, box or redaction was drawn into the pixels. */
    val burned: Boolean,
    val label: String? = null,
    val capturedAt: Instant? = null,
) {
    override fun equals(other: Any?) = other is CapturedShot && other.mediaType == mediaType && other.data.contentEquals(data) &&
        other.width == width && other.height == height && other.burned == burned && other.label == label && other.capturedAt == capturedAt
    override fun hashCode() = data.contentHashCode()
}

/** The bytes of one attachment: the multipart part named [id]. */
class AttachmentPart(val id: String, val mediaType: String, val data: ByteArray) {
    val filename: String get() = id + when (mediaType) {
        "image/png" -> ".png"
        "image/jpeg" -> ".jpg"
        "application/json" -> ".json"
        else -> ""
    }
}

/** What the device reports about itself, read by the app; plain values so the encoder stays testable. */
data class DeviceFacts(
    val osVersion: String? = null,
    val model: String? = null,
    /** BCP 47, such as `en-US`. */
    val locale: String? = null,
    /** IANA, such as `America/Los_Angeles`. */
    val timezone: String? = null,
    val screenWidth: Int? = null,
    val screenHeight: Int? = null,
    val density: Double? = null,
    val dark: Boolean? = null,
)

/**
 * Builds the envelope the Android capture app sends: client kind `system`,
 * one `screenshot` attachment per image (`shot-1` to `shot-5`), the sheet's
 * comments as annotations on them, and the device.
 */
object SystemCaptureReport {
    const val CLIENT_NAME = "feedback-capture-android"

    fun newId(): String = UUID.randomUUID().toString().lowercase()

    /**
     * [comments] carry their screenshot's index in `image` (null is the first).
     * [app] is what the images show; with none the surface is `system` and nothing
     * names an app. [destination] is one of the product's destinations; null means all of them.
     */
    fun build(
        id: String,
        product: String,
        createdAt: Instant,
        clientVersion: String,
        message: String,
        shots: List<CapturedShot>,
        comments: List<FeedbackComment>,
        device: DeviceFacts,
        app: ReportedApp? = null,
        destination: String? = null,
    ): Pair<ReportEnvelope, List<AttachmentPart>> {
        val ids = shots.indices.map { "shot-${it + 1}" }
        val attachments = shots.mapIndexed { i, s ->
            ReportAttachment(
                id = ids[i], type = AttachmentType.Screenshot, mediaType = s.mediaType, bytes = s.data.size,
                size = ReportSize(s.width, s.height), capturedAt = s.capturedAt, label = s.label,
                markup = if (s.burned) Markup.Burned else Markup.None,
            )
        }
        val annotations = comments.map { c ->
            ReportAnnotation(
                attachment = ids.getOrElse(c.image ?: 0) { ids.firstOrNull() ?: "shot-1" },
                x = round4(c.x), y = round4(c.y), w = c.w?.let(::round4), h = c.h?.let(::round4),
                text = c.text.trim().ifEmpty { null },
            )
        }
        val screen = if (device.screenWidth != null && device.screenHeight != null && device.screenWidth > 0 && device.screenHeight > 0) {
            ReportSize(device.screenWidth, device.screenHeight, device.density)
        } else null
        val envelope = ReportEnvelope(
            id = id,
            product = product,
            createdAt = createdAt,
            client = ReportClient(CLIENT_NAME, clientVersion, ClientKind.System),
            message = message.trim().ifEmpty { null },
            routing = destination?.let { ReportRouting(destination = it) },
            attachments = attachments,
            annotations = annotations,
            context = ReportContext(
                app = app?.let { ReportApp(id = line(it.packageName), version = line(it.version), build = line(it.build)) },
                surface = if (app == null) ReportSurface(SurfaceKind.System)
                else ReportSurface(SurfaceKind.App, packageName = line(app.packageName), appName = line(app.name)),
                device = ReportDevice(
                    platform = Platform.Android, osVersion = device.osVersion, model = device.model,
                    locale = device.locale, timezone = device.timezone, screen = screen,
                    appearance = device.dark?.let { if (it) Appearance.Dark else Appearance.Light },
                ),
            ),
        )
        val parts = shots.mapIndexed { i, s -> AttachmentPart(ids[i], s.mediaType, s.data) }
        return envelope to parts
    }

    /** The schema's `line`: at most 300 characters. */
    private fun line(v: String?): String? = v?.trim()?.take(300)?.ifEmpty { null }

    private fun round4(v: Double): Double = Math.round(v.coerceIn(0.0, 1.0) * 10_000) / 10_000.0
}
