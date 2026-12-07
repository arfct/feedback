package com.artifact.feedbackkit

import kotlin.math.abs
import kotlin.math.exp
import kotlin.random.Random

/**
 * How the floating feedback button arrives: it flies in fast from just off
 * the left or right edge of [area], ricochets off the sides and the top, falls under gravity, bounces
 * on the bottom until it stops, and rolls to rest. Then it settles against the
 * nearer side edge like a dropped button ([FloatingButtonLayout.drop]).
 *
 * Every speed is scaled to the area, so it plays the same on any screen.
 * [step] advances it; it's pure, and the same rules run on iOS. The area
 * can change between steps (system bars measured late, a rotation): the
 * button stays inside the latest one.
 */
class FloatingButtonEntrance(
    area: Rect,
    private val button: Double,
    random: Random = Random.Default,
) {
    var position: Point
        private set
    var velocity: Point
        private set
    var elapsed = 0.0
        private set
    var done = false
        private set
    /** Wall, ceiling and floor hits so far. */
    var bounces = 0
        private set
    /** Whether it's fully on screen yet; the side walls hold it only from then on. */
    var entered = false
        private set

    var area: Rect = area
        private set
    private val minX get() = area.minX
    private val maxX get() = maxOf(area.minX, area.maxX - button)
    private val minY get() = area.minY
    private val floor get() = maxOf(area.minY, area.maxY - button)
    private val gravity get() = GRAVITY * area.height

    init {
        val fromLeft = random.nextBoolean()
        val y = area.minY + area.height * (0.15 + random.nextDouble() * 0.25)
        position = Point(if (fromLeft) area.minX - button else area.maxX, y)
        val speed = area.width * (2.6 + random.nextDouble() * 0.8)
        val up = -area.height * (0.2 + random.nextDouble() * 0.5)
        velocity = Point(if (fromLeft) speed else -speed, up)
    }

    /** Advances [seconds] inside [area]; long frames are split so a hit is never skipped. */
    fun step(seconds: Double, area: Rect = this.area) {
        this.area = area
        var left = seconds
        while (left > 0 && !done) {
            val dt = minOf(left, MAX_STEP)
            advance(dt)
            left -= dt
        }
    }

    private fun advance(dt: Double) {
        elapsed += dt
        var (x, y) = position
        var (vx, vy) = velocity
        if (y > floor) y = floor
        if (entered && x > maxX) x = maxX
        val onFloor = y >= floor && vy == 0.0
        if (!onFloor) vy += gravity * dt
        x += vx * dt
        y += vy * dt
        if (!entered && x >= minX && x <= maxX) entered = true
        if (entered) {
            if (x < minX) { x = minX; vx = -vx * WALL; bounces++ }
            if (x > maxX) { x = maxX; vx = -vx * WALL; bounces++ }
        }
        if (y < minY) { y = minY; vy = -vy * WALL; bounces++ }
        if (y > floor) {
            y = floor
            if (vy < REST_SPEED * area.height) {
                vy = 0.0
            } else {
                vy = -vy * FLOOR
                vx *= FLOOR_GRIP
                bounces++
            }
        }
        if (y >= floor && vy == 0.0) vx *= exp(-ROLL * dt)
        position = Point(x, y)
        velocity = Point(vx, vy)
        if ((y >= floor && vy == 0.0 && abs(vx) < STOP_SPEED * area.width) || elapsed >= MAX_SECONDS) {
            velocity = Point(0.0, 0.0)
            done = true
        }
    }

    /** Where it settles once [done]: the nearer side edge, at the bottom. */
    fun placement(): FloatingButtonLayout.Placement = FloatingButtonLayout.drop(area, button, position)

    companion object {
        /** Areas per second squared. */
        const val GRAVITY = 5.0
        const val WALL = 0.82
        const val FLOOR = 0.5
        const val FLOOR_GRIP = 0.9
        /** Rolling friction, per second. */
        const val ROLL = 6.0
        /** Below this upward speed off the floor (areas per second) it stops bouncing. */
        const val REST_SPEED = 0.3
        const val STOP_SPEED = 0.12
        const val MAX_SECONDS = 4.0
        const val MAX_STEP = 1.0 / 240
    }
}
