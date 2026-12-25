import CoreGraphics

/// Where the edit screen puts the screenshot.
public enum EditLayout {
    /// The screenshot's frame: as large as fits the space less `gap` on every
    /// side, keeping its aspect, centred. The space is what the system bars leave free.
    public static func screenshot(image: CGSize, in space: CGRect, gap: CGFloat = 12) -> CGRect {
        let area = space.insetBy(dx: min(gap, space.width / 2), dy: min(gap, space.height / 2))
        let aspect = image.width / max(1, image.height)
        var w = area.width
        var h = w / max(0.0001, aspect)
        if h > area.height {
            h = area.height
            w = h * aspect
        }
        return CGRect(x: area.minX + (area.width - w) / 2, y: area.minY + (area.height - h) / 2, width: w, height: h)
    }

    /// Whether the screenshot strip goes down the left of the canvas (true) or
    /// across the top (false): whichever side leaves the screenshot larger once
    /// it's fitted into the rest of `space`. A tall screenshot in a roomy-wide
    /// space (a portrait phone) has spare width, so the column costs it
    /// nothing; one in a space wider than it (the iPhone Duo) has spare height,
    /// so the row does. Depends only on the space and the screenshot, never on
    /// where the strip is now, so it can't oscillate; ties go to the top.
    public static func stripOnLeft(image: CGSize, in space: CGRect, stripHeight: CGFloat, columnWidth: CGFloat, gap: CGFloat = 12) -> Bool {
        var top = space
        top.origin.y += stripHeight
        top.size.height = max(0, top.height - stripHeight)
        var left = space
        left.origin.x += columnWidth
        left.size.width = max(0, left.width - columnWidth)
        let a = screenshot(image: image, in: top, gap: gap).width
        let b = screenshot(image: image, in: left, gap: gap).width
        // Half a point of slack so rounding never picks a side.
        return b > a + 0.5
    }

    /// The same, for a full-width space between `top` and `toolbarTop`.
    public static func screenshot(image: CGSize, in screen: CGSize, top: CGFloat, toolbarTop: CGFloat, gap: CGFloat = 12) -> CGRect {
        screenshot(image: image, in: CGRect(x: 0, y: top, width: screen.width, height: max(0, toolbarTop - top)), gap: gap)
    }
}
