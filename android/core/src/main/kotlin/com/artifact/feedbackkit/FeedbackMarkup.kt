package com.artifact.feedbackkit

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * A drawing on the screenshot, burned into the uploaded image. Points are
 * normalized to 0...1 of the image, so a drawing made at any display size
 * lands on the same pixels.
 */
data class FeedbackMarkup(val tool: Tool, val points: List<Point>) {
    enum class Tool { Pen, Box, Redact }

    /** A tap with a drawing tool leaves nothing to keep. */
    val isVisible: Boolean
        get() {
            val first = points.firstOrNull() ?: return false
            val last = points.last()
            return if (tool == Tool.Pen) points.size > 1 else first.x != last.x && first.y != last.y
        }

    /** The box's rectangle in normalized coordinates. */
    val rect: Rect
        get() {
            val first = points.firstOrNull() ?: return Rect.ZERO
            val last = points.last()
            return Rect(min(first.x, last.x), min(first.y, last.y), abs(last.x - first.x), abs(last.y - first.y))
        }
}

/** The encoded screenshot: what goes in the `image` form field. */
class FeedbackImage(val data: ByteArray, val mimeType: String) {
    val filename: String get() = if (mimeType == "image/png") "screenshot.png" else "screenshot.jpg"

    override fun equals(other: Any?) = other is FeedbackImage && other.mimeType == mimeType && other.data.contentEquals(data)
    override fun hashCode() = 31 * data.contentHashCode() + mimeType.hashCode()
}

/** The platform's half of the encoder: flatten at a scale, then compress. */
interface FeedbackBitmapCodec {
    /** The screenshot with the markup burned in, at [scale] of its size, as PNG bytes. */
    fun png(scale: Double): ByteArray?
    /** The same as JPEG at [quality] (0...1). */
    fun jpeg(scale: Double, quality: Double): ByteArray?
}

/** Flattens the markup into the screenshot and encodes it under the relay's limit. */
object FeedbackImageEncoder {
    /** The web sheet's ink, #ff3b30. */
    const val INK: Long = 0xFFFF3B30

    /** The line weight for an image this wide, in its pixels (the web sheet's rule). */
    fun weight(width: Int): Double = max(4, (width.toDouble() / 150).roundToInt()).toDouble()

    /** PNG when it fits, then JPEG at 0.85, shrinking to 70% each round, as the web sheet does. */
    fun encode(codec: FeedbackBitmapCodec, limit: Int = FeedbackLimits.MAX_IMAGE_BYTES): FeedbackImage? {
        var scale = 1.0
        repeat(4) {
            codec.png(scale)?.let { if (it.size <= limit) return FeedbackImage(it, "image/png") }
            codec.jpeg(scale, 0.85)?.let { if (it.size <= limit) return FeedbackImage(it, "image/jpeg") }
            scale *= 0.7
        }
        return null
    }
}
