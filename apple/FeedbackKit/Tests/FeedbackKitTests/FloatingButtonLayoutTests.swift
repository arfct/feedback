import CoreGraphics
import Testing
@testable import FeedbackKit

@Suite struct FloatingButtonLayoutTests {
    let area = CGRect(x: 16, y: 40, width: 368, height: 720)
    let button: CGFloat = 56

    @Test func restsAgainstAnEdgeAtItsFraction() {
        let rest = FloatingButtonLayout.origin(in: area, button: button, placement: .init(side: .right, fraction: 2.0 / 3.0))
        #expect(rest.x == 328)
        #expect(abs(rest.y - (40 + 664 * 2 / 3)) < 1e-9)
        #expect(FloatingButtonLayout.origin(in: area, button: button, placement: .init(side: .left, fraction: 0)) == CGPoint(x: 16, y: 40))
        #expect(FloatingButtonLayout.origin(in: area, button: button, placement: .init(side: .left, fraction: 1.5)) == CGPoint(x: 16, y: 704))
    }

    @Test func firstRestsInTheBottomLeftCorner() {
        #expect(FloatingButtonLayout.Placement.default == .init(side: .left, fraction: 1))
        #expect(FloatingButtonLayout.origin(in: area, button: button, placement: .default) == CGPoint(x: 16, y: 704))
    }

    @Test func dropsOnTheLeftUnlessPastTwoThirds() {
        let left = FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 100, y: 372))
        #expect(left.side == .left)
        #expect(abs(left.fraction - 0.5) < 1e-9)
        // Past the middle but short of two thirds (centre 16 + 368 * 2/3 = 261.33): still the left.
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 220, y: 372)).side == .left)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 233, y: 372)).side == .left)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 234, y: 372)).side == .right)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 300, y: 372)).side == .right)
    }

    @Test func aDropInTheBottomQuarterGoesToTheBottom() {
        // Travel 664 from y 40: a quarter from the bottom is y 538.
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 16, y: 538)).fraction == 1)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 328, y: 650)) == .init(side: .right, fraction: 1))
        let above = FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 16, y: 537))
        #expect(abs(above.fraction - 497.0 / 664) < 1e-9)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 16, y: 40)).fraction == 0)
    }

    @Test func aFlingWinsOverTheNearerEdge() {
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 40, y: 300), velocityX: 600).side == .right)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 300, y: 300), velocityX: -600).side == .left)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 40, y: 300), velocityX: 300).side == .left)
    }

    @Test func dropsOffscreenComeBackInside() {
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: -200, y: 2000)) == .init(side: .left, fraction: 1))
    }

    let screen = CGRect(x: 0, y: 0, width: 400, height: 800)

    @Test func aThrowOffAnyEdgeTakesTheButtonAway() {
        let middle = CGPoint(x: 200, y: 400)
        #expect(FloatingButtonLayout.flingExit(center: middle, velocity: CGVector(dx: -2000, dy: 0), bounds: screen) == .left)
        #expect(FloatingButtonLayout.flingExit(center: middle, velocity: CGVector(dx: 2000, dy: 100), bounds: screen) == .right)
        #expect(FloatingButtonLayout.flingExit(center: CGPoint(x: 200, y: 150), velocity: CGVector(dx: 0, dy: -1800), bounds: screen) == .top)
        #expect(FloatingButtonLayout.flingExit(center: CGPoint(x: 200, y: 650), velocity: CGVector(dx: 300, dy: 1800), bounds: screen) == .bottom)
    }

    @Test func aDiagonalThrowLeavesByTheEdgeItReachesFirst() {
        // Near the right edge, thrown up and right: it crosses the right edge long before the top.
        #expect(FloatingButtonLayout.flingExit(center: CGPoint(x: 360, y: 400), velocity: CGVector(dx: 1200, dy: -1200), bounds: screen) == .right)
        #expect(FloatingButtonLayout.flingExit(center: CGPoint(x: 200, y: 60), velocity: CGVector(dx: 1200, dy: -1200), bounds: screen) == .top)
    }

    @Test func aSlowDragThatEndsAtAnEdgeStays() {
        // Right against the edge, but moving slowly: it settles.
        #expect(FloatingButtonLayout.flingExit(center: CGPoint(x: 372, y: 400), velocity: CGVector(dx: 600, dy: 0), bounds: screen) == nil)
        #expect(FloatingButtonLayout.flingExit(center: CGPoint(x: 28, y: 780), velocity: CGVector(dx: -900, dy: 900), bounds: screen) == nil)
        #expect(FloatingButtonLayout.flingExit(center: CGPoint(x: 372, y: 400), velocity: .zero, bounds: screen) == nil)
    }

    @Test func aFastThrowThatStaysOnScreenSettles() {
        // From the left edge across the screen: the projection lands inside, so it moves sides instead.
        #expect(FloatingButtonLayout.flingExit(center: CGPoint(x: 40, y: 400), velocity: CGVector(dx: 1600, dy: 0), bounds: screen) == nil)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 16, y: 372), velocityX: 1600).side == .right)
        // A fast drag along an edge stays too.
        #expect(FloatingButtonLayout.flingExit(center: CGPoint(x: 372, y: 100), velocity: CGVector(dx: 0, dy: 1700), bounds: screen) == nil)
    }

    @Test func theThrownButtonEndsWhollyOffScreenOnItsLine() {
        let origin = CGPoint(x: 172, y: 372)
        let left = FloatingButtonLayout.flingTarget(origin: origin, velocity: CGVector(dx: -2000, dy: -500), bounds: screen, button: button, edge: .left)
        #expect(left.x <= -button)
        #expect(abs((left.y - origin.y) / (left.x - origin.x) - 0.25) < 1e-9)
        let right = FloatingButtonLayout.flingTarget(origin: origin, velocity: CGVector(dx: 2000, dy: 0), bounds: screen, button: button, edge: .right)
        #expect(right.x >= 400 && right.x < 400.001 && right.y == 372)
        let top = FloatingButtonLayout.flingTarget(origin: origin, velocity: CGVector(dx: 0, dy: -2000), bounds: screen, button: button, edge: .top)
        #expect(top.y <= -button && top.x == origin.x)
        let bottom = FloatingButtonLayout.flingTarget(origin: origin, velocity: CGVector(dx: 0, dy: 2000), bounds: screen, button: button, edge: .bottom)
        #expect(bottom.y >= 800)
    }

    @Test func theMenuGrowsFromTheButton() {
        let size = CGSize(width: 240, height: 180)
        #expect(FloatingButtonLayout.menu(in: area, button: button, origin: CGPoint(x: 328, y: 600), size: size) == CGRect(x: 144, y: 476, width: 240, height: 180))
        #expect(FloatingButtonLayout.menu(in: area, button: button, origin: CGPoint(x: 16, y: 60), size: size) == CGRect(x: 16, y: 60, width: 240, height: 180))
        let clamped = FloatingButtonLayout.menu(in: area, button: button, origin: CGPoint(x: 16, y: 704), size: CGSize(width: 240, height: 900))
        #expect(area.contains(clamped))
    }
}

/// A seeded generator, so a failure names the run that failed.
private struct SplitMix: RandomNumberGenerator {
    var state: UInt64
    mutating func next() -> UInt64 {
        state &+= 0x9E37_79B9_7F4A_7C15
        var z = state
        z = (z ^ (z >> 30)) &* 0xBF58_476D_1CE4_E5B9
        z = (z ^ (z >> 27)) &* 0x94D0_49BB_1331_11EB
        return z ^ (z >> 31)
    }
}

@Suite struct FloatingButtonEntranceTests {
    let area = CGRect(x: 16, y: 40, width: 368, height: 720)
    let button: CGFloat = 56

    private func play(seed: UInt64, frame: Double = 1.0 / 60) -> FloatingButtonEntrance {
        var random = SplitMix(state: seed)
        var entrance = FloatingButtonEntrance(area: area, button: button, random: &random)
        var frames = 0
        while !entrance.done && frames < 600 {
            entrance.step(frame)
            if entrance.entered { #expect(entrance.position.x >= area.minX && entrance.position.x <= area.maxX - button) }
            #expect(entrance.position.y >= area.minY && entrance.position.y <= area.maxY - button)
            frames += 1
        }
        return entrance
    }

    @Test(arguments: 0..<20 as Range<UInt64>)
    func fliesInFastFromOffASide(seed: UInt64) {
        var random = SplitMix(state: seed)
        var entrance = FloatingButtonEntrance(area: area, button: button, random: &random)
        let fromLeft = entrance.position.x == area.minX - button
        #expect(fromLeft || entrance.position.x == area.maxX)
        #expect(fromLeft ? entrance.velocity.dx >= 2.6 * area.width : entrance.velocity.dx <= -2.6 * area.width)
        #expect(entrance.position.y < area.midY)
        #expect(!entrance.entered)
        entrance.step(0.2)
        #expect(entrance.entered)
    }

    @Test(arguments: 0..<50 as Range<UInt64>)
    func ricochetsAndComesToRestOnTheFloor(seed: UInt64) {
        let entrance = play(seed: seed)
        #expect(entrance.done)
        #expect(entrance.elapsed < FloatingButtonEntrance.maxSeconds)
        #expect(entrance.bounces >= 3)
        #expect(entrance.position.y == area.maxY - button)
        #expect(entrance.placement.fraction == 1)
        #expect(entrance.position.x == area.minX)
        #expect(entrance.placement == .default)
    }

    @Test func aLongFrameDoesNotTunnelThroughAWall() {
        #expect(play(seed: 7, frame: 0.25).done)
    }

    @Test func staysInsideAnAreaThatShrinks() {
        var random = SplitMix(state: 2)
        var entrance = FloatingButtonEntrance(area: CGRect(x: 0, y: 0, width: 400, height: 844), button: button, random: &random)
        entrance.step(1.0 / 60)
        while !entrance.done {
            entrance.step(1.0 / 60, in: area)
            #expect(entrance.position.y <= area.maxY - button)
            if entrance.entered { #expect(entrance.position.x <= area.maxX - button) }
        }
        #expect(entrance.position.y == area.maxY - button)
    }
}
