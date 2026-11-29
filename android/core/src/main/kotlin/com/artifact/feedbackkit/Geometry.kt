package com.artifact.feedbackkit

import kotlin.math.max
import kotlin.math.min

/** A point in any unit; the sheet uses pixels, the draft uses 0...1 of the image. */
data class Point(val x: Double, val y: Double)

data class Size(val width: Double, val height: Double)

/** A rectangle with its origin at the top left, as on screen. */
data class Rect(val x: Double, val y: Double, val width: Double, val height: Double) {
    val minX get() = x
    val minY get() = y
    val maxX get() = x + width
    val maxY get() = y + height
    val midX get() = x + width / 2
    val midY get() = y + height / 2
    val origin get() = Point(x, y)
    val size get() = Size(width, height)

    fun inset(dx: Double, dy: Double) = Rect(x + dx, y + dy, max(0.0, width - 2 * dx), max(0.0, height - 2 * dy))

    fun contains(other: Rect) = other.minX >= minX && other.minY >= minY && other.maxX <= maxX && other.maxY <= maxY

    companion object {
        val ZERO = Rect(0.0, 0.0, 0.0, 0.0)

        /** The rectangle spanning two corners, in either order. */
        fun spanning(a: Point, b: Point) = Rect(min(a.x, b.x), min(a.y, b.y), kotlin.math.abs(a.x - b.x), kotlin.math.abs(a.y - b.y))
    }
}
