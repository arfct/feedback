package com.artifact.feedbackkit

import kotlin.math.max
import kotlin.math.min

/** Where the edit screen puts the screenshot. */
object EditLayout {
    /**
     * The screenshot's frame: as large as fits [space] less [gap] on every side,
     * keeping its aspect, centred. The space is what the system bars leave free.
     */
    fun screenshot(image: Size, space: Rect, gap: Double = 12.0): Rect {
        val area = space.inset(min(gap, space.width / 2), min(gap, space.height / 2))
        val aspect = image.width / max(1.0, image.height)
        var w = area.width
        var h = w / max(0.0001, aspect)
        if (h > area.height) {
            h = area.height
            w = h * aspect
        }
        return Rect(area.minX + (area.width - w) / 2, area.minY + (area.height - h) / 2, w, h)
    }

    /**
     * Whether the screenshot strip goes down the left of the canvas (true) or
     * across the top (false): whichever side leaves the screenshot larger once
     * it's fitted into the rest of [space]. A tall screenshot in a roomy-wide
     * space (a portrait phone) has spare width, so the column costs it
     * nothing; one in a space wider than it (a landscape phone, the iPhone Duo)
     * has spare height, so the row does. Depends only on the space and the
     * screenshot, never on where the strip is now, so it can't oscillate; ties
     * go to the top.
     */
    fun stripOnLeft(image: Size, space: Rect, stripHeight: Double, columnWidth: Double, gap: Double = 12.0): Boolean {
        val top = Rect(space.x, space.y + stripHeight, space.width, max(0.0, space.height - stripHeight))
        val left = Rect(space.x + columnWidth, space.y, max(0.0, space.width - columnWidth), space.height)
        val a = screenshot(image, top, gap).width
        val b = screenshot(image, left, gap).width
        // Half a unit of slack so rounding never picks a side.
        return b > a + 0.5
    }

    /** The same, for a full-width space between [top] and [toolbarTop]. */
    fun screenshot(image: Size, screen: Size, top: Double, toolbarTop: Double, gap: Double = 12.0): Rect =
        screenshot(image, Rect(0.0, top, screen.width, max(0.0, toolbarTop - top)), gap)
}

/** The screen's corner radius, so the screenshot on the sheet has the device's corners. */
object DisplayCorner {
    /**
     * The radius for a screenshot drawn [drawnWidth] wide from a screen [screenWidth]
     * wide: the display's radius times the same scale. Square-cornered screens
     * (radius 0) stay square.
     */
    fun scaled(radius: Double, drawnWidth: Double, screenWidth: Double): Double {
        if (radius <= 0 || screenWidth <= 0 || drawnWidth <= 0) return 0.0
        return radius * drawnWidth / screenWidth
    }
}
