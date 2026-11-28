import CoreGraphics

/// Where a comment's bubble floats: collapsed on its spot, expanded beside its
/// pin (or below its region), flipped and clamped so it stays inside the visible area.
public enum BubbleLayout {
    public static let gap: CGFloat = 10

    /// - Parameters:
    ///   - anchor: the pin, or the region's bottom-left corner, in view points.
    ///   - size: the bubble's size.
    ///   - bounds: the area it must stay inside (the screen minus margins and keyboard).
    /// - Returns: the bubble's frame.
    public static func frame(anchor: CGPoint, size: CGSize, in bounds: CGRect) -> CGRect {
        // Prefer below-right of the pin; go above when there's no room below, left when no room right.
        var x = anchor.x + gap
        var y = anchor.y + gap
        if x + size.width > bounds.maxX { x = anchor.x - gap - size.width }
        if y + size.height > bounds.maxY { y = anchor.y - gap - size.height }
        x = min(max(x, bounds.minX), max(bounds.minX, bounds.maxX - size.width))
        y = min(max(y, bounds.minY), max(bounds.minY, bounds.maxY - size.height))
        return CGRect(origin: CGPoint(x: x, y: y), size: size)
    }

    /// A collapsed bubble sits on its spot: `inset` is where, inside the bubble,
    /// its number's centre is, and it lands on `anchor` unless that would leave `bounds`.
    public static func pinned(anchor: CGPoint, size: CGSize, inset: CGPoint, in bounds: CGRect) -> CGRect {
        let x = min(max(anchor.x - inset.x, bounds.minX), max(bounds.minX, bounds.maxX - size.width))
        let y = min(max(anchor.y - inset.y, bounds.minY), max(bounds.minY, bounds.maxY - size.height))
        return CGRect(origin: CGPoint(x: x, y: y), size: size)
    }

    /// How far to raise the canvas so a frame clears the keyboard; zero when it already does.
    public static func lift(for frame: CGRect, keyboardTop: CGFloat, margin: CGFloat = 12) -> CGFloat {
        max(0, frame.maxY + margin - keyboardTop)
    }
}
