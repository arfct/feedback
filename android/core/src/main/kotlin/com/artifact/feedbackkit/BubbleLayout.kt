package com.artifact.feedbackkit

import kotlin.math.max
import kotlin.math.min

/**
 * Where a comment sits: its pin on its spot, expanded beside its pin (or below
 * its region), flipped and clamped so it stays inside the visible area.
 */
object BubbleLayout {
    const val GAP = 10.0

    /**
     * The expanded bubble's frame.
     * @param anchor the pin, or the region's bottom-left corner.
     * @param size the bubble's size.
     * @param bounds the area it must stay inside (the screen minus margins and keyboard).
     */
    fun frame(anchor: Point, size: Size, bounds: Rect): Rect {
        // Prefer below-right of the pin; go above when there's no room below, left when no room right.
        var x = anchor.x + GAP
        var y = anchor.y + GAP
        if (x + size.width > bounds.maxX) x = anchor.x - GAP - size.width
        if (y + size.height > bounds.maxY) y = anchor.y - GAP - size.height
        x = min(max(x, bounds.minX), max(bounds.minX, bounds.maxX - size.width))
        y = min(max(y, bounds.minY), max(bounds.minY, bounds.maxY - size.height))
        return Rect(x, y, size.width, size.height)
    }

    /** The corner of a pin that sits on its point. */
    enum class Corner { BottomLeft, BottomRight, TopLeft, TopRight }

    data class Pin(val frame: Rect, val corner: Corner)

    /**
     * A pin with one corner on [anchor]: bottom-left, so the pin sits above and to
     * the right of its point, unless that would cross an edge of [bounds]; then the
     * right or top corner takes its place.
     */
    fun pin(anchor: Point, size: Size, bounds: Rect): Pin {
        val right = anchor.x + size.width > bounds.maxX
        val top = anchor.y - size.height < bounds.minY
        val corner = when {
            !top && !right -> Corner.BottomLeft
            !top && right -> Corner.BottomRight
            top && !right -> Corner.TopLeft
            else -> Corner.TopRight
        }
        var x = if (right) anchor.x - size.width else anchor.x
        var y = if (top) anchor.y else anchor.y - size.height
        x = min(max(x, bounds.minX), max(bounds.minX, bounds.maxX - size.width))
        y = min(max(y, bounds.minY), max(bounds.minY, bounds.maxY - size.height))
        return Pin(Rect(x, y, size.width, size.height), corner)
    }

    /** How far to raise the canvas so a frame clears the keyboard; zero when it already does. */
    fun lift(frame: Rect, keyboardTop: Double, margin: Double = 12.0): Double = max(0.0, frame.maxY + margin - keyboardTop)
}
