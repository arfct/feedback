import CoreGraphics
import Foundation

/// How the floating feedback button arrives: it flies in fast from just off
/// the left or right edge of `area`, ricochets off the sides and the top, and falls under a
/// gravity tilted `tiltDegrees` toward the bottom left: it bounces on the
/// bottom until it stops and rolls into the bottom-left corner, where it
/// rests (`FloatingButtonLayout.Placement.default`).
///
/// Every speed is scaled to the area, so it plays the same on any screen.
/// The same rules as Android's `FloatingButtonEntrance`. The area can change
/// between steps (a rotation): the button stays inside the latest one.
struct FloatingButtonEntrance {
    static let gravity: CGFloat = 5.0
    /// How far gravity leans from straight down toward the left.
    static let tiltDegrees: Double = 15.0
    static let wall: CGFloat = 0.82
    static let floorBounce: CGFloat = 0.5
    static let floorGrip: CGFloat = 0.9
    /// What a roll into the left wall keeps.
    static let floorWall: CGFloat = 0.3
    /// Rolling friction, per second.
    static let roll: Double = 1.0
    /// Below this upward speed off the floor (areas per second) it stops bouncing.
    static let restSpeed: CGFloat = 0.3
    static let stopSpeed: CGFloat = 0.3
    static let maxSeconds: Double = 4.0
    static let maxStep: Double = 1.0 / 240

    private(set) var area: CGRect
    let button: CGFloat
    private(set) var position: CGPoint
    private(set) var velocity: CGVector
    private(set) var elapsed: Double = 0
    private(set) var done = false
    /// Wall, ceiling and floor hits so far.
    private(set) var bounces = 0
    /// Whether it's fully on screen yet; the side walls hold it only from then on.
    private(set) var entered = false

    init<R: RandomNumberGenerator>(area: CGRect, button: CGFloat, random: inout R) {
        self.area = area
        self.button = button
        let fromLeft = Bool.random(using: &random)
        let y = area.minY + area.height * CGFloat(Double.random(in: 0.15..<0.4, using: &random))
        position = CGPoint(x: fromLeft ? area.minX - button : area.maxX, y: y)
        let speed = area.width * CGFloat(Double.random(in: 2.6..<3.4, using: &random))
        let up = -area.height * CGFloat(Double.random(in: 0.2..<0.7, using: &random))
        velocity = CGVector(dx: fromLeft ? speed : -speed, dy: up)
    }

    init(area: CGRect, button: CGFloat) {
        var random = SystemRandomNumberGenerator()
        self.init(area: area, button: button, random: &random)
    }

    private var maxX: CGFloat { max(area.minX, area.maxX - button) }
    private var floor: CGFloat { max(area.minY, area.maxY - button) }

    /// Advances `seconds` inside `area`; long frames are split so a hit is never skipped.
    mutating func step(_ seconds: Double, in area: CGRect? = nil) {
        if let area { self.area = area }
        var left = seconds
        while left > 0 && !done {
            let dt = min(left, Self.maxStep)
            advance(dt)
            left -= dt
        }
    }

    private mutating func advance(_ dt: Double) {
        elapsed += dt
        let t = CGFloat(dt)
        var x = entered ? min(position.x, maxX) : position.x, y = min(position.y, floor)
        var vx = velocity.dx, vy = velocity.dy
        let onFloor = y >= floor && vy == 0
        let tilt = Self.tiltDegrees * .pi / 180
        if !onFloor { vy += Self.gravity * area.height * CGFloat(cos(tilt)) * t }
        vx -= Self.gravity * area.height * CGFloat(sin(tilt)) * t
        x += vx * t
        y += vy * t
        if !entered && x >= area.minX && x <= maxX { entered = true }
        if entered {
            if x < area.minX { x = area.minX; vx = -vx * (onFloor ? Self.floorWall : Self.wall); bounces += 1 }
            if x > maxX { x = maxX; vx = -vx * Self.wall; bounces += 1 }
        }
        if y < area.minY { y = area.minY; vy = -vy * Self.wall; bounces += 1 }
        if y > floor {
            y = floor
            if vy < Self.restSpeed * area.height {
                vy = 0
            } else {
                vy = -vy * Self.floorBounce
                vx *= Self.floorGrip
                bounces += 1
            }
        }
        if y >= floor && vy == 0 { vx *= CGFloat(exp(-Self.roll * dt)) }
        position = CGPoint(x: x, y: y)
        velocity = CGVector(dx: vx, dy: vy)
        let resting = y >= floor && vy == 0 && x <= area.minX && abs(vx) < Self.stopSpeed * area.width
        if resting || elapsed >= Self.maxSeconds {
            velocity = .zero
            done = true
        }
    }

    /// Where it settles once `done`: the bottom of the left edge.
    var placement: FloatingButtonLayout.Placement {
        FloatingButtonLayout.drop(in: area, button: button, origin: position)
    }
}
