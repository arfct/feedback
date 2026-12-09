import CoreGraphics

/// Where the floating feedback button rests and where its menu opens, in
/// points inside `area`: the window's safe area less a margin. The same
/// rules as Android's `FloatingButtonLayout`.
///
/// The button rests against the left or right edge, at a height kept as a
/// fraction of the travel, so it lands in the same place after a rotation.
/// It leans to the bottom left: it starts there, a drop picks the left edge
/// unless the button is past `rightSideThreshold` of the width, and a drop in
/// the bottom `1 - bottomSnap` of the travel goes all the way down.
/// The menu grows out of the button: it keeps the button's outer edge and,
/// in the lower half of the area, its bottom edge; otherwise its top edge.
enum FloatingButtonLayout {
    enum Side: String, Sendable { case left, right }

    struct Placement: Equatable, Sendable {
        var side: Side
        var fraction: CGFloat

        /// Where the button first appears: the bottom of the left edge.
        static let `default` = Placement(side: .left, fraction: 1)
    }

    /// A release this fast (pt/s) towards one edge sends the button there, wherever it is.
    static let flingVelocity: CGFloat = 400
    /// A slow release settles on the right only with its centre past this fraction of the width.
    static let rightSideThreshold: CGFloat = 2.0 / 3.0
    /// A release at or below this fraction of the travel settles at the bottom.
    static let bottomSnap: CGFloat = 0.75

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

    /// Where a button released at `origin` settles: the left edge unless it's past
    /// `rightSideThreshold`, or the edge a fling points at; at its height, or the
    /// bottom when it's in the bottom quarter.
    static func drop(in area: CGRect, button: CGFloat, origin: CGPoint, velocityX: CGFloat = 0) -> Placement {
        let clamped = clamp(in: area, button: button, origin: origin)
        let side: Side
        if abs(velocityX) >= flingVelocity {
            side = velocityX < 0 ? .left : .right
        } else {
            side = clamped.x + button / 2 < area.minX + area.width * rightSideThreshold ? .left : .right
        }
        let travel = area.height - button
        let fraction = min(1, max(0, travel <= 0 ? 0 : (clamped.y - area.minY) / travel))
        return Placement(side: side, fraction: fraction >= bottomSnap ? 1 : fraction)
    }

    enum Edge: String, Sendable { case left, right, top, bottom }

    /// A throw has to be at least this fast (pt/s) to take the button off the screen.
    static let flingExitSpeed: CGFloat = 1500
    /// How far ahead a throw is projected, in seconds.
    static let flingProjection: CGFloat = 0.2

    /// The screen edge a release throws the button off, or nil when it should
    /// settle as usual. `center` is the button's centre and `bounds` the
    /// screen, in the same space; `velocity` is in points per second. Only a
    /// throw counts: at least `minimumSpeed`, with the centre projected
    /// `projection` seconds ahead past an edge. The edge is the first one that
    /// projection crosses.
    static func flingExit(
        center: CGPoint,
        velocity: CGVector,
        bounds: CGRect,
        minimumSpeed: CGFloat = flingExitSpeed,
        projection: CGFloat = flingProjection
    ) -> Edge? {
        guard (velocity.dx * velocity.dx + velocity.dy * velocity.dy).squareRoot() >= minimumSpeed else { return nil }
        let projected = CGPoint(x: center.x + velocity.dx * projection, y: center.y + velocity.dy * projection)
        guard !bounds.contains(projected) else { return nil }
        var best: (edge: Edge, time: CGFloat)?
        func consider(_ edge: Edge, distance: CGFloat, speed: CGFloat) {
            guard speed > 0 else { return }
            let time = max(0, distance) / speed
            if best == nil || time < best!.time { best = (edge, time) }
        }
        if velocity.dx < 0 { consider(.left, distance: center.x - bounds.minX, speed: -velocity.dx) }
        if velocity.dx > 0 { consider(.right, distance: bounds.maxX - center.x, speed: velocity.dx) }
        if velocity.dy < 0 { consider(.top, distance: center.y - bounds.minY, speed: -velocity.dy) }
        if velocity.dy > 0 { consider(.bottom, distance: bounds.maxY - center.y, speed: velocity.dy) }
        return best?.edge
    }

    /// Where a button thrown off `edge` from `origin` (its top left) ends: on
    /// the line of the throw, just past the edge, wholly off the screen.
    static func flingTarget(origin: CGPoint, velocity: CGVector, bounds: CGRect, button: CGFloat, edge: Edge) -> CGPoint {
        let travel: CGFloat
        switch edge {
        case .left: travel = (origin.x - (bounds.minX - button)) / max(1, -velocity.dx)
        case .right: travel = (bounds.maxX - origin.x) / max(1, velocity.dx)
        case .top: travel = (origin.y - (bounds.minY - button)) / max(1, -velocity.dy)
        case .bottom: travel = (bounds.maxY - origin.y) / max(1, velocity.dy)
        }
        let time = max(0, travel)
        var target = CGPoint(x: origin.x + velocity.dx * time, y: origin.y + velocity.dy * time)
        // Exactly past the edge, whatever rounding did.
        switch edge {
        case .left: target.x = min(target.x, bounds.minX - button)
        case .right: target.x = max(target.x, bounds.maxX)
        case .top: target.y = min(target.y, bounds.minY - button)
        case .bottom: target.y = max(target.y, bounds.maxY)
        }
        return target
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
