package com.artifact.feedbackkit

import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Where the floating feedback button rests and where its menu opens. All in
 * pixels, inside [area]: the screen less the system bars and a margin.
 *
 * The button rests against the left or right edge, at a height kept as a
 * fraction of the travel, so it lands in the same place after a rotation.
 * The menu grows out of the button: it keeps the button's outer edge and,
 * in the lower half of the screen, its bottom edge; otherwise its top edge.
 */
object FloatingButtonLayout {
    enum class Side { Left, Right }

    data class Placement(val side: Side, val fraction: Double) {
        companion object {
            /** Where the button first appears: right edge, two thirds down. */
            val DEFAULT = Placement(Side.Right, 2.0 / 3.0)
        }
    }

    /** A release this fast (px/s) towards one edge sends the button there, wherever it is. */
    const val FLING_VELOCITY = 1000.0

    /** The button's top left at rest. */
    fun origin(area: Rect, button: Double, placement: Placement): Point {
        val x = if (placement.side == Side.Left) area.minX else area.maxX - button
        val travel = max(0.0, area.height - button)
        return Point(x, area.minY + travel * placement.fraction.coerceIn(0.0, 1.0))
    }

    /** Keeps a dragged button's top left inside the area. */
    fun clamp(area: Rect, button: Double, origin: Point) = Point(
        origin.x.coerceIn(area.minX, max(area.minX, area.maxX - button)),
        origin.y.coerceIn(area.minY, max(area.minY, area.maxY - button)),
    )

    /** Where a button released at [origin] settles: the nearer edge, or the one a fling points at. */
    fun drop(area: Rect, button: Double, origin: Point, velocityX: Double = 0.0): Placement {
        val clamped = clamp(area, button, origin)
        val side = when {
            abs(velocityX) >= FLING_VELOCITY -> if (velocityX < 0) Side.Left else Side.Right
            clamped.x + button / 2 < area.midX -> Side.Left
            else -> Side.Right
        }
        val travel = area.height - button
        val fraction = if (travel <= 0) 0.0 else (clamped.y - area.minY) / travel
        return Placement(side, fraction.coerceIn(0.0, 1.0))
    }

    /** The open menu's frame, grown from the button at [origin]. */
    fun menu(area: Rect, button: Double, origin: Point, menu: Size): Rect {
        val width = min(menu.width, area.width)
        val height = min(menu.height, area.height)
        val leftEdge = origin.x + button / 2 < area.midX
        val x = if (leftEdge) origin.x else origin.x + button - width
        val growsUp = origin.y + button / 2 > area.midY
        val y = if (growsUp) origin.y + button - height else origin.y
        return Rect(
            x.coerceIn(area.minX, max(area.minX, area.maxX - width)),
            y.coerceIn(area.minY, max(area.minY, area.maxY - height)),
            width,
            height,
        )
    }
}
