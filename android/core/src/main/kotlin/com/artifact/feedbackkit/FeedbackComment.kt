package com.artifact.feedbackkit

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * A comment on a screenshot: a point, or a region when it has a size.
 * Coordinates are normalized to 0...1 of the image, as the relay expects.
 */
data class FeedbackComment(
    val x: Double,
    val y: Double,
    val w: Double? = null,
    val h: Double? = null,
    val text: String,
    /** The 0-based index of the report's screenshot it's placed on; null means screenshot 0. */
    val image: Int? = null,
) {
    val isRegion: Boolean get() = w != null && h != null

    internal fun contains(px: Double, py: Double): Boolean {
        val w = w ?: return false
        val h = h ?: return false
        return px >= x && px <= x + w && py >= y && py <= y + h
    }
}

/** The relay's limits on a report (src/reports.ts and src/review.ts). */
object FeedbackLimits {
    /** Spoken for a screenshot on the confirm step, e.g. "Screenshot, 1 comment, 0 drawings". */
    fun screenshotSummary(comments: Int, drawings: Int): String =
        "Screenshot, $comments comment${if (comments == 1) "" else "s"}, $drawings drawing${if (drawings == 1) "" else "s"}"

    /** Comments per report, across all its screenshots. */
    const val MAX_COMMENTS = 20
    /** Characters of comment text per report, across all its screenshots. */
    const val MAX_COMMENT_CHARACTERS = 3000
    const val MAX_MESSAGE_CHARACTERS = 5000
    /** The relay accepts 10 MB; the client stays under 9.5 MB as the web sheet does. */
    const val MAX_IMAGE_BYTES = (9.5 * 1024 * 1024).toInt()
    /** Screenshots per report; the relay refuses a sixth with `too_many_images`. */
    const val MAX_SCREENSHOTS = 5
    /** The images of one report together (the relay's request budget less room for the rest of the form). */
    const val MAX_REPORT_IMAGE_BYTES = 25 * 1024 * 1024

    /** What each image of a report with [count] screenshots may weigh: its share of the budget, or the single-image limit. */
    fun imageBytes(count: Int): Int = minOf(MAX_IMAGE_BYTES, MAX_REPORT_IMAGE_BYTES / maxOf(1, count))
}

/**
 * The relay's `parsePoints`, so the sheet never sends a set the relay refuses.
 * Text lengths count UTF-16 code units, as JavaScript does (and as Kotlin strings are).
 */
object CommentRules {
    // Normalized sums such as 0.1 + 0.9 may land a rounding error past the edge.
    private const val EDGE = 1 + 1e-9

    /** Validates untyped JSON (the decoded `pins` field). Null when the relay would refuse it. */
    fun parse(value: JsonElement?): List<FeedbackComment>? {
        val list = value as? JsonArray ?: return null
        if (list.size > FeedbackLimits.MAX_COMMENTS) return null
        val comments = mutableListOf<FeedbackComment>()
        var total = 0
        for (item in list) {
            val obj = item as? JsonObject ?: return null
            val text = JsonText.string(obj["text"]) ?: return null
            if (!validText(text)) return null
            val x = JsonText.number(obj["x"]) ?: return null
            val y = JsonText.number(obj["y"]) ?: return null
            if (!coordinate(x) || !coordinate(y)) return null
            var comment = FeedbackComment(x = x, y = y, text = jsTrim(text))
            if (obj.containsKey("image")) {
                val index = JsonText.number(obj["image"]) ?: return null
                if (index < 0 || index >= FeedbackLimits.MAX_SCREENSHOTS || index != Math.floor(index)) return null
                comment = comment.copy(image = index.toInt())
            }
            if (obj.containsKey("w") || obj.containsKey("h")) {
                val w = JsonText.number(obj["w"]) ?: return null
                val h = JsonText.number(obj["h"]) ?: return null
                if (!extent(w) || !extent(h) || x + w > EDGE || y + h > EDGE) return null
                comment = comment.copy(w = w, h = h)
            }
            total += text.length
            if (total > FeedbackLimits.MAX_COMMENT_CHARACTERS) return null
            comments += comment
        }
        return comments
    }

    /** Validates the sheet's own comments; null when the relay would refuse them. */
    fun validate(comments: List<FeedbackComment>): List<FeedbackComment>? = parse(toJson(comments))

    fun toJson(comments: List<FeedbackComment>): JsonArray = JsonArray(comments.map { c ->
        val map = linkedMapOf<String, JsonElement>("x" to JsonPrimitive(c.x), "y" to JsonPrimitive(c.y), "text" to JsonPrimitive(c.text))
        c.w?.let { map["w"] = JsonPrimitive(it) }
        c.h?.let { map["h"] = JsonPrimitive(it) }
        c.image?.let { map["image"] = JsonPrimitive(it) }
        JsonObject(map)
    })

    /** The `pins` form field: sorted keys, numbers as JavaScript writes them. */
    fun json(comments: List<FeedbackComment>): String = comments.joinToString(",", "[", "]") { c ->
        val map = linkedMapOf<String, Any>("x" to c.x, "y" to c.y, "text" to c.text)
        c.w?.let { map["w"] = it }
        c.h?.let { map["h"] = it }
        c.image?.let { map["image"] = it }
        JsonText.sortedObject(map)
    }

    internal fun validText(text: String) = jsTrim(text).isNotEmpty() && text.length <= FeedbackLimits.MAX_MESSAGE_CHARACTERS
    private fun coordinate(v: Double) = v >= 0 && v <= 1
    private fun extent(v: Double) = v > 0 && v <= 1
}
