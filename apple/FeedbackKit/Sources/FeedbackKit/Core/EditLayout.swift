import CoreGraphics

/// Where the edit screen puts the screenshot and the toolbar.
public enum EditLayout {
    /// The screenshot's frame: 90% of the screen's width, or smaller when that
    /// can't fit between the top safe area and the toolbar, centred in that space.
    /// It never reaches the toolbar.
    public static func screenshot(image: CGSize, in screen: CGSize, top: CGFloat, toolbarTop: CGFloat, gap: CGFloat = 12) -> CGRect {
        let space = CGRect(x: 0, y: top + gap, width: screen.width, height: max(0, toolbarTop - gap - (top + gap)))
        let aspect = image.width / max(1, image.height)
        var w = screen.width * 0.9
        var h = w / max(0.0001, aspect)
        if h > space.height {
            h = space.height
            w = h * aspect
        }
        return CGRect(x: (screen.width - w) / 2, y: space.minY + (space.height - h) / 2, width: w, height: h)
    }
}
