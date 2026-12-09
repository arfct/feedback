package com.artifact.feedbackkit

import com.artifact.feedbackkit.FloatingButtonLayout.Edge
import com.artifact.feedbackkit.FloatingButtonLayout.Placement
import com.artifact.feedbackkit.FloatingButtonLayout.Side
import org.junit.jupiter.api.Assertions.assertEquals
import org.junit.jupiter.api.Assertions.assertFalse
import org.junit.jupiter.api.Assertions.assertNull
import org.junit.jupiter.api.Assertions.assertTrue
import org.junit.jupiter.api.Test
import kotlin.math.sin
import kotlin.random.Random

class ShakeTests {
    private val ms = 1_000_000L
    private val gravity = 9.81

    /** Samples every 20 ms (the sensor's game rate) from [start] for [duration] ms. */
    private fun ShakeDetector.feed(start: Long, duration: Long, value: (Long) -> Triple<Double, Double, Double>): Long? {
        var t = start
        while (t <= start + duration) {
            val (x, y, z) = value(t)
            if (add(t * ms, x, y, z)) return t
            t += 20
        }
        return null
    }

    private fun shake(t: Long) = Triple(18.0 * sin(t / 40.0), 4.0, gravity)

    @Test
    fun aFirmShakeCountsOnce() {
        val detector = ShakeDetector()
        val first = detector.feed(0, 800, ::shake)
        assertTrue(first != null && first in 250..520, "shake at $first")
        // The rest of the same shake falls in the cooldown.
        assertEquals(null, detector.feed(first!! + 20, 700, ::shake))
    }

    @Test
    fun aSecondShakeAfterTheCooldownCounts() {
        val detector = ShakeDetector()
        val first = detector.feed(0, 800, ::shake)!!
        assertTrue(detector.feed(first + 1100, 800, ::shake) != null)
    }

    @Test
    fun restingAndWalkingDoNot() {
        val detector = ShakeDetector()
        assertEquals(null, detector.feed(0, 3000) { Triple(0.1, 0.2, gravity) })
        // Walking: about 2 steps a second, peaks near 12 m/s².
        assertEquals(null, detector.feed(3000, 3000) { t -> Triple(1.0, 2.0, gravity + 2.5 * sin(t / 80.0)) })
    }

    @Test
    fun oneJoltDoesNot() {
        val detector = ShakeDetector()
        // Setting the phone down hard: 100 ms of spikes, then rest.
        assertEquals(null, detector.feed(0, 1000) { t -> if (t < 100) Triple(0.0, 0.0, 30.0) else Triple(0.0, 0.0, gravity) })
    }
}

class FloatingButtonLayoutTests {
    private val area = Rect(16.0, 40.0, 368.0, 720.0) // 400 x 800 less margins and bars
    private val button = 56.0

    @Test
    fun restsAgainstAnEdgeAtItsFraction() {
        val rest = FloatingButtonLayout.origin(area, button, Placement(Side.Right, 2.0 / 3.0))
        assertEquals(328.0, rest.x)
        assertEquals(40.0 + 664.0 * 2 / 3, rest.y, 1e-9)
        assertEquals(Point(16.0, 40.0), FloatingButtonLayout.origin(area, button, Placement(Side.Left, 0.0)))
        assertEquals(Point(16.0, 704.0), FloatingButtonLayout.origin(area, button, Placement(Side.Left, 1.5)))
    }

    @Test
    fun firstRestsInTheBottomLeftCorner() {
        assertEquals(Placement(Side.Left, 1.0), Placement.DEFAULT)
        assertEquals(Point(16.0, 704.0), FloatingButtonLayout.origin(area, button, Placement.DEFAULT))
    }

    @Test
    fun dropsOnTheLeftUnlessPastTwoThirds() {
        val left = FloatingButtonLayout.drop(area, button, Point(100.0, 372.0))
        assertEquals(Side.Left, left.side)
        assertEquals(0.5, left.fraction, 1e-9)
        // Past the middle but short of two thirds (centre 16 + 368 * 2/3 = 261.33): still the left.
        assertEquals(Side.Left, FloatingButtonLayout.drop(area, button, Point(220.0, 372.0)).side)
        assertEquals(Side.Left, FloatingButtonLayout.drop(area, button, Point(233.0, 372.0)).side)
        assertEquals(Side.Right, FloatingButtonLayout.drop(area, button, Point(234.0, 372.0)).side)
        assertEquals(Side.Right, FloatingButtonLayout.drop(area, button, Point(300.0, 372.0)).side)
    }

    @Test
    fun aDropInTheBottomQuarterGoesToTheBottom() {
        // Travel 664 from y 40: a quarter from the bottom is y 538.
        assertEquals(1.0, FloatingButtonLayout.drop(area, button, Point(16.0, 538.0)).fraction)
        assertEquals(Placement(Side.Right, 1.0), FloatingButtonLayout.drop(area, button, Point(328.0, 650.0)))
        assertEquals(497.0 / 664, FloatingButtonLayout.drop(area, button, Point(16.0, 537.0)).fraction, 1e-9)
        assertEquals(0.0, FloatingButtonLayout.drop(area, button, Point(16.0, 40.0)).fraction)
    }

    @Test
    fun aFlingWinsOverTheNearerEdge() {
        assertEquals(Side.Right, FloatingButtonLayout.drop(area, button, Point(40.0, 300.0), velocityX = 1500.0).side)
        assertEquals(Side.Left, FloatingButtonLayout.drop(area, button, Point(300.0, 300.0), velocityX = -1500.0).side)
        assertEquals(Side.Left, FloatingButtonLayout.drop(area, button, Point(40.0, 300.0), velocityX = 900.0).side)
    }

    @Test
    fun dropsOffscreenComeBackInside() {
        val placement = FloatingButtonLayout.drop(area, button, Point(-200.0, 2000.0))
        assertEquals(Placement(Side.Left, 1.0), placement)
    }

    private val screen = Rect(0.0, 0.0, 400.0, 800.0)
    private val exit = 1500.0

    private fun flingExit(cx: Double, cy: Double, vx: Double, vy: Double) =
        FloatingButtonLayout.flingExit(Point(cx, cy), Point(vx, vy), screen, exit)

    @Test
    fun aThrowOffAnyEdgeTakesTheButtonAway() {
        assertEquals(Edge.Left, flingExit(200.0, 400.0, -2000.0, 0.0))
        assertEquals(Edge.Right, flingExit(200.0, 400.0, 2000.0, 100.0))
        assertEquals(Edge.Top, flingExit(200.0, 150.0, 0.0, -1800.0))
        assertEquals(Edge.Bottom, flingExit(200.0, 650.0, 300.0, 1800.0))
    }

    @Test
    fun aDiagonalThrowLeavesByTheEdgeItReachesFirst() {
        assertEquals(Edge.Right, flingExit(360.0, 400.0, 1200.0, -1200.0))
        assertEquals(Edge.Top, flingExit(200.0, 60.0, 1200.0, -1200.0))
    }

    @Test
    fun aSlowDragThatEndsAtAnEdgeStays() {
        assertNull(flingExit(372.0, 400.0, 600.0, 0.0))
        assertNull(flingExit(28.0, 780.0, -900.0, 900.0))
        assertNull(flingExit(372.0, 400.0, 0.0, 0.0))
    }

    @Test
    fun aFastThrowThatStaysOnScreenSettles() {
        // From the left edge across the screen: the projection lands inside, so it moves sides instead.
        assertNull(flingExit(40.0, 400.0, 1600.0, 0.0))
        assertEquals(Side.Right, FloatingButtonLayout.drop(area, button, Point(16.0, 372.0), velocityX = 1600.0).side)
        // A fast drag along an edge stays too.
        assertNull(flingExit(372.0, 100.0, 0.0, 1700.0))
    }

    @Test
    fun theThrownButtonEndsWhollyOffScreenOnItsLine() {
        val origin = Point(172.0, 372.0)
        val left = FloatingButtonLayout.flingTarget(origin, Point(-2000.0, -500.0), screen, button, Edge.Left)
        assertTrue(left.x <= -button)
        assertEquals(0.25, (left.y - origin.y) / (left.x - origin.x), 1e-9)
        val right = FloatingButtonLayout.flingTarget(origin, Point(2000.0, 0.0), screen, button, Edge.Right)
        assertEquals(400.0, right.x, 1e-6)
        assertEquals(372.0, right.y)
        val top = FloatingButtonLayout.flingTarget(origin, Point(0.0, -2000.0), screen, button, Edge.Top)
        assertTrue(top.y <= -button && top.x == origin.x)
        assertTrue(FloatingButtonLayout.flingTarget(origin, Point(0.0, 2000.0), screen, button, Edge.Bottom).y >= 800.0)
    }

    @Test
    fun theMenuGrowsFromTheButton() {
        val menu = Size(240.0, 180.0)
        // Lower right: keeps the right and bottom edges.
        val low = FloatingButtonLayout.menu(area, button, Point(328.0, 600.0), menu)
        assertEquals(Rect(144.0, 476.0, 240.0, 180.0), low)
        // Upper left: keeps the left and top edges.
        val high = FloatingButtonLayout.menu(area, button, Point(16.0, 60.0), menu)
        assertEquals(Rect(16.0, 60.0, 240.0, 180.0), high)
        // Near the top, growing down past nothing; near the bottom it stays inside.
        val clamped = FloatingButtonLayout.menu(area, button, Point(16.0, 704.0), Size(240.0, 900.0))
        assertTrue(area.contains(clamped))
        assertFalse(clamped.height > area.height)
    }
}

class FloatingButtonEntranceTests {
    private val area = Rect(36.0, 120.0, 1008.0, 2040.0)
    private val button = 154.0

    private fun play(seed: Int, frame: Double = 1.0 / 60): FloatingButtonEntrance {
        val entrance = FloatingButtonEntrance(area, button, Random(seed))
        var frames = 0
        while (!entrance.done && frames < 600) {
            entrance.step(frame)
            val p = entrance.position
            if (entrance.entered) assertTrue(p.x >= area.minX && p.x <= area.maxX - button, "x ${p.x} left the area")
            assertTrue(p.y >= area.minY && p.y <= area.maxY - button, "y ${p.y} left the area")
            frames++
        }
        return entrance
    }

    @Test fun fliesInFastFromOffASide() {
        for (seed in 0 until 20) {
            val entrance = FloatingButtonEntrance(area, button, Random(seed))
            val p = entrance.position
            val fromLeft = p.x == area.minX - button
            assertTrue(fromLeft || p.x == area.maxX, "seed $seed starts at ${p.x}")
            assertTrue(if (fromLeft) entrance.velocity.x >= 2.6 * area.width else entrance.velocity.x <= -2.6 * area.width)
            assertTrue(p.y < area.minY + area.height / 2)
            assertTrue(!entrance.entered)
            entrance.step(0.2)
            assertTrue(entrance.entered, "seed $seed still off screen after 0.2 s")
        }
    }

    @Test fun ricochetsAndComesToRestOnTheFloor() {
        for (seed in 0 until 50) {
            val entrance = play(seed)
            assertTrue(entrance.done)
            assertTrue(entrance.elapsed < FloatingButtonEntrance.MAX_SECONDS, "seed $seed ran out the clock")
            assertTrue(entrance.bounces >= 3, "seed $seed bounced ${entrance.bounces} times")
            assertEquals(area.maxY - button, entrance.position.y, 1e-9)
            assertEquals(1.0, entrance.placement().fraction, 1e-9)
        }
    }

    @Test fun aLongFrameDoesNotTunnelThroughAWall() {
        val entrance = play(seed = 7, frame = 0.25)
        assertTrue(entrance.done)
    }

    @Test fun staysInsideAnAreaThatShrinks() {
        val entrance = FloatingButtonEntrance(Rect(0.0, 0.0, 1080.0, 2400.0), button, Random(2))
        entrance.step(1.0 / 60)
        while (!entrance.done) {
            entrance.step(1.0 / 60, area)
            assertTrue(entrance.position.y <= area.maxY - button)
            if (entrance.entered) assertTrue(entrance.position.x <= area.maxX - button)
        }
        assertEquals(area.maxY - button, entrance.position.y, 1e-9)
    }

    @Test fun rollsIntoTheBottomLeftCorner() {
        for (seed in 0 until 50) {
            val entrance = play(seed)
            assertEquals(area.minX, entrance.position.x, 1e-9, "seed $seed")
            assertEquals(Placement.DEFAULT, entrance.placement())
        }
    }
}
