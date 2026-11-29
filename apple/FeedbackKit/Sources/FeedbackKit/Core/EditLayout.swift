import CoreGraphics

/// Where the edit screen puts the screenshot.
public enum EditLayout {
    /// The screenshot's frame: 90% of the space's width, or smaller when that
    /// can't fit the space's height, centred in the space. The space is what the
    /// system bars leave free; the screenshot keeps `gap` from its top and bottom.
    public static func screenshot(image: CGSize, in space: CGRect, gap: CGFloat = 12) -> CGRect {
        let area = CGRect(x: space.minX, y: space.minY + gap, width: space.width, height: max(0, space.height - 2 * gap))
        let aspect = image.width / max(1, image.height)
        var w = space.width * 0.9
        var h = w / max(0.0001, aspect)
        if h > area.height {
            h = area.height
            w = h * aspect
        }
        return CGRect(x: area.minX + (area.width - w) / 2, y: area.minY + (area.height - h) / 2, width: w, height: h)
    }

    /// The same, for a full-width space between `top` and `toolbarTop`.
    public static func screenshot(image: CGSize, in screen: CGSize, top: CGFloat, toolbarTop: CGFloat, gap: CGFloat = 12) -> CGRect {
        screenshot(image: image, in: CGRect(x: 0, y: top, width: screen.width, height: max(0, toolbarTop - top)), gap: gap)
    }
}
