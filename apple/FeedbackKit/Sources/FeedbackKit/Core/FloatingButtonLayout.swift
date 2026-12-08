import CoreGraphics

/// Where the floating feedback button rests and where its menu opens, in
/// points inside `area`: the window's safe area less a margin. The same
/// rules as Android's `FloatingButtonLayout`.
///
/// The button rests against the left or right edge, at a height kept as a
/// fraction of the travel, so it lands in the same place after a rotation.
/// The menu grows out of the button: it keeps the button's outer edge and,
/// in the lower half of the area, its bottom edge; otherwise its top edge.
enum FloatingButtonLayout {
    enum Side: String, Sendable { case left, right }

    struct Placement: Equatable, Sendable {
        var side: Side
        var fraction: CGFloat

        /// Where the button first appears: right edge, two thirds down.
        static let `default` = Placement(side: .right, fraction: 2.0 / 3.0)
    }

    /// A release this fast (pt/s) towards one edge sends the button there, wherever it is.
    static let flingVelocity: CGFloat = 400

    /// The button's top left at rest.
    static func origin(in area: CGRect, button: CGFloat, placement: Placement) -> CGPoint {
        let x = placement.side == .left ? area.minX : area.maxX - button
        let travel = max(0, area.height - button)
        return CGPoint(x: x, y: area.minY + travel * min(1, max(0, placement.fraction)))
    }

    /// Keeps a dragged button's top left inside the area.
    static func clamp(in area: CGRect, button: CGFloat, origin: CGPoint) -> CGPoint {
        CGPoint(
            x: min(max(origin.x, area.minX), max(area.minX, area.maxX - button)),
            y: min(max(origin.y, area.minY), max(area.minY, area.maxY - button))
        )
    }

    /// Where a button released at `origin` settles: the nearer edge, or the one a fling points at.
    static func drop(in area: CGRect, button: CGFloat, origin: CGPoint, velocityX: CGFloat = 0) -> Placement {
        let clamped = clamp(in: area, button: button, origin: origin)
        let side: Side
        if abs(velocityX) >= flingVelocity {
            side = velocityX < 0 ? .left : .right
        } else {
            side = clamped.x + button / 2 < area.midX ? .left : .right
        }
        let travel = area.height - button
        let fraction = travel <= 0 ? 0 : (clamped.y - area.minY) / travel
        return Placement(side: side, fraction: min(1, max(0, fraction)))
    }

    /// The open menu's frame, grown from the button at `origin`.
    static func menu(in area: CGRect, button: CGFloat, origin: CGPoint, size: CGSize) -> CGRect {
        let width = min(size.width, area.width)
        let height = min(size.height, area.height)
        let leftEdge = origin.x + button / 2 < area.midX
        let x = leftEdge ? origin.x : origin.x + button - width
        let growsUp = origin.y + button / 2 > area.midY
        let y = growsUp ? origin.y + button - height : origin.y
        return CGRect(
            x: min(max(x, area.minX), max(area.minX, area.maxX - width)),
            y: min(max(y, area.minY), max(area.minY, area.maxY - height)),
            width: width,
            height: height
        )
    }
}
