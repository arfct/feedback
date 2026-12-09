package com.artifact.feedbackkit

import kotlin.math.abs
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min

/**
 * Where the floating feedback button rests and where its menu opens. All in
 * pixels, inside [area]: the screen less the system bars and a margin.
 *
 * The button rests against the left or right edge, at a height kept as a
 * fraction of the travel, so it lands in the same place after a rotation.
 * It leans to the bottom left: it starts there, a drop picks the left edge
 * unless the button is past [RIGHT_SIDE_THRESHOLD] of the width, and a drop in
 * the bottom `1 - `[BOTTOM_SNAP] of the travel goes all the way down.
 * The menu grows out of the button: it keeps the button's outer edge and,
 * in the lower half of the screen, its bottom edge; otherwise its top edge.
 */
object FloatingButtonLayout {
    enum class Side { Left, Right }

    data class Placement(val side: Side, val fraction: Double) {
        companion object {
            /** Where the button first appears: the bottom of the left edge. */
            val DEFAULT = Placement(Side.Left, 1.0)
        }
    }

    /** A release this fast (px/s) towards one edge sends the button there, wherever it is. */
    const val FLING_VELOCITY = 1000.0

    /** A slow release settles on the right only with its centre past this fraction of the width. */
    const val RIGHT_SIDE_THRESHOLD = 2.0 / 3.0

    /** A release at or below this fraction of the travel settles at the bottom. */
    const val BOTTOM_SNAP = 0.75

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

    /**
     * Where a button released at [origin] settles: the left edge unless it's past
     * [RIGHT_SIDE_THRESHOLD], or the edge a fling points at; at its height, or the
     * bottom when it's in the bottom quarter.
     */
    fun drop(area: Rect, button: Double, origin: Point, velocityX: Double = 0.0): Placement {
        val clamped = clamp(area, button, origin)
        val side = when {
            abs(velocityX) >= FLING_VELOCITY -> if (velocityX < 0) Side.Left else Side.Right
            clamped.x + button / 2 < area.minX + area.width * RIGHT_SIDE_THRESHOLD -> Side.Left
            else -> Side.Right
        }
        val travel = area.height - button
        val fraction = (if (travel <= 0) 0.0 else (clamped.y - area.minY) / travel).coerceIn(0.0, 1.0)
        return Placement(side, if (fraction >= BOTTOM_SNAP) 1.0 else fraction)
    }

    enum class Edge { Left, Right, Top, Bottom }

    /** A throw has to be at least this fast, in dp/s, to take the button off the screen (multiply by the density). */
    const val FLING_EXIT_SPEED_DP = 1500.0

    /** How far ahead a throw is projected, in seconds. */
    const val FLING_PROJECTION = 0.2

    /**
     * The screen edge a release throws the button off, or null when it should
     * settle as usual. [center] is the button's centre and [bounds] the screen,
     * in the same space; [velocity] is per second, in the same units. Only a
     * throw counts: at least [minimumSpeed], with the centre projected
     * [projection] seconds ahead past an edge. The edge is the first one that
     * projection crosses. The same rule as iOS's `flingExit`.
     */
    fun flingExit(center: Point, velocity: Point, bounds: Rect, minimumSpeed: Double, projection: Double = FLING_PROJECTION): Edge? {
        if (hypot(velocity.x, velocity.y) < minimumSpeed) return null
        val px = center.x + velocity.x * projection
        val py = center.y + velocity.y * projection
        if (px >= bounds.minX && px < bounds.maxX && py >= bounds.minY && py < bounds.maxY) return null
        var best: Edge? = null
        var bestTime = Double.MAX_VALUE
        fun consider(edge: Edge, distance: Double, speed: Double) {
            if (speed <= 0) return
            val time = max(0.0, distance) / speed
            if (time < bestTime) { best = edge; bestTime = time }
        }
        if (velocity.x < 0) consider(Edge.Left, center.x - bounds.minX, -velocity.x)
        if (velocity.x > 0) consider(Edge.Right, bounds.maxX - center.x, velocity.x)
        if (velocity.y < 0) consider(Edge.Top, center.y - bounds.minY, -velocity.y)
        if (velocity.y > 0) consider(Edge.Bottom, bounds.maxY - center.y, velocity.y)
        return best
    }

    /**
     * Where a button thrown off [edge] from [origin] (its top left) ends: on
     * the line of the throw, just past the edge, wholly off the screen.
     */
    fun flingTarget(origin: Point, velocity: Point, bounds: Rect, button: Double, edge: Edge): Point {
        val time = max(0.0, when (edge) {
            Edge.Left -> (origin.x - (bounds.minX - button)) / max(1.0, -velocity.x)
            Edge.Right -> (bounds.maxX - origin.x) / max(1.0, velocity.x)
            Edge.Top -> (origin.y - (bounds.minY - button)) / max(1.0, -velocity.y)
            Edge.Bottom -> (bounds.maxY - origin.y) / max(1.0, velocity.y)
        })
        var x = origin.x + velocity.x * time
        var y = origin.y + velocity.y * time
        // Exactly past the edge, whatever rounding did.
        when (edge) {
            Edge.Left -> x = min(x, bounds.minX - button)
            Edge.Right -> x = max(x, bounds.maxX)
            Edge.Top -> y = min(y, bounds.minY - button)
            Edge.Bottom -> y = max(y, bounds.maxY)
        }
        return Point(x, y)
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
