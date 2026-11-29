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

    /// The same, for a full-width space between `top` and `toolbarTop`.
    public static func screenshot(image: CGSize, in screen: CGSize, top: CGFloat, toolbarTop: CGFloat, gap: CGFloat = 12) -> CGRect {
        screenshot(image: image, in: CGRect(x: 0, y: top, width: screen.width, height: max(0, toolbarTop - top)), gap: gap)
    }
}
