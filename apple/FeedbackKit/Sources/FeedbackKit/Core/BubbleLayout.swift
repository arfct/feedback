import CoreGraphics

/// Where a comment sits: its pin on its spot, expanded beside its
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

    /// The corner of a pin that sits on its point.
    public enum Corner: Sendable, Equatable {
        case bottomLeft, bottomRight, topLeft, topRight
    }

    /// A pin with one corner on `anchor`: bottom-left, so the pin sits above and
    /// to the right of its point, unless that would cross an edge of `bounds`;
    /// then the right or top corner takes its place.
    public static func pin(anchor: CGPoint, size: CGSize, in bounds: CGRect) -> (frame: CGRect, corner: Corner) {
        let right = anchor.x + size.width > bounds.maxX
        let top = anchor.y - size.height < bounds.minY
        let corner: Corner = switch (top, right) {
        case (false, false): .bottomLeft
        case (false, true): .bottomRight
        case (true, false): .topLeft
        case (true, true): .topRight
        }
        var x = right ? anchor.x - size.width : anchor.x
        var y = top ? anchor.y : anchor.y - size.height
        x = min(max(x, bounds.minX), max(bounds.minX, bounds.maxX - size.width))
        y = min(max(y, bounds.minY), max(bounds.minY, bounds.maxY - size.height))
        return (CGRect(x: x, y: y, width: size.width, height: size.height), corner)
    }

    /// How far to raise the canvas so a frame clears the keyboard; zero when it already does.
    public static func lift(for frame: CGRect, keyboardTop: CGFloat, margin: CGFloat = 12) -> CGFloat {
        max(0, frame.maxY + margin - keyboardTop)
    }
}
