import CoreGraphics
import Testing
@testable import FeedbackKit

@Suite struct FloatingButtonLayoutTests {
    let area = CGRect(x: 16, y: 40, width: 368, height: 720)
    let button: CGFloat = 56

    @Test func restsAgainstAnEdgeAtItsFraction() {
        let rest = FloatingButtonLayout.origin(in: area, button: button, placement: .default)
        #expect(rest.x == 328)
        #expect(abs(rest.y - (40 + 664 * 2 / 3)) < 1e-9)
        #expect(FloatingButtonLayout.origin(in: area, button: button, placement: .init(side: .left, fraction: 0)) == CGPoint(x: 16, y: 40))
        #expect(FloatingButtonLayout.origin(in: area, button: button, placement: .init(side: .left, fraction: 1.5)) == CGPoint(x: 16, y: 704))
    }

    @Test func dropsOnTheNearerEdge() {
        let left = FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 100, y: 372))
        #expect(left.side == .left)
        #expect(abs(left.fraction - 0.5) < 1e-9)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 220, y: 372)).side == .right)
    }

    @Test func aFlingWinsOverTheNearerEdge() {
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 40, y: 300), velocityX: 600).side == .right)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 300, y: 300), velocityX: -600).side == .left)
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: 40, y: 300), velocityX: 300).side == .left)
    }

    @Test func dropsOffscreenComeBackInside() {
        #expect(FloatingButtonLayout.drop(in: area, button: button, origin: CGPoint(x: -200, y: 2000)) == .init(side: .left, fraction: 1))
    }

    @Test func theMenuGrowsFromTheButton() {
        let size = CGSize(width: 240, height: 180)
        #expect(FloatingButtonLayout.menu(in: area, button: button, origin: CGPoint(x: 328, y: 600), size: size) == CGRect(x: 144, y: 476, width: 240, height: 180))
        #expect(FloatingButtonLayout.menu(in: area, button: button, origin: CGPoint(x: 16, y: 60), size: size) == CGRect(x: 16, y: 60, width: 240, height: 180))
        let clamped = FloatingButtonLayout.menu(in: area, button: button, origin: CGPoint(x: 16, y: 704), size: CGSize(width: 240, height: 900))
        #expect(area.contains(clamped))
    }
}
