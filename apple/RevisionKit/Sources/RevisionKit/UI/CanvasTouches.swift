#if os(iOS)
import SwiftUI
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// One touch on the canvas, from touch-down, with whether it is Apple Pencil.
/// SwiftUI's `DragGesture` doesn't say which kind of touch it is.
final class CanvasTouchRecognizer: UIGestureRecognizer {
    private(set) var isPencil = false
    var start: CGPoint?
    private var tracked: UITouch?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard tracked == nil, let touch = touches.first else {
            touches.forEach { ignore($0, for: event) }
            return
        }
        tracked = touch
        isPencil = touch.type == .pencil
        state = .began
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let tracked, touches.contains(tracked) else { return }
        state = .changed
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let tracked, touches.contains(tracked) else { return }
        state = .ended
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        state = .cancelled
    }

    override func reset() {
        tracked = nil
        isPencil = false
        start = nil
    }
}

/// A drag that starts at touch-down (taps included), in the view's own coordinates.
struct CanvasTouches: UIGestureRecognizerRepresentable {
    struct Touch {
        var start: CGPoint
        var location: CGPoint
        var isPencil: Bool
        var distance: CGFloat { hypot(location.x - start.x, location.y - start.y) }
    }

    var onChanged: (Touch) -> Void
    var onEnded: (Touch) -> Void
    var onCancelled: () -> Void

    func makeUIGestureRecognizer(context: Context) -> CanvasTouchRecognizer {
        CanvasTouchRecognizer()
    }

    func handleUIGestureRecognizerAction(_ recognizer: CanvasTouchRecognizer, context: Context) {
        let location = context.converter.localLocation
        if recognizer.state == .began { recognizer.start = location }
        let touch = Touch(start: recognizer.start ?? location, location: location, isPencil: recognizer.isPencil)
        switch recognizer.state {
        case .began, .changed: onChanged(touch)
        case .ended: onEnded(touch)
        case .cancelled, .failed: onCancelled()
        default: break
        }
    }
}

enum ApplePencil {
    /// Whether to show the pen as Apple Pencil before a Pencil touch is seen:
    /// iPad, or the system setting that only Apple Pencil draws.
    @MainActor static var likely: Bool {
        UIDevice.current.userInterfaceIdiom == .pad || UIPencilInteraction.prefersPencilOnlyDrawing
    }

    /// The pen tool's symbol.
    static func penSymbol(pencil: Bool) -> String {
        guard pencil else { return "scribble" }
        return UIImage(systemName: "applepencil.tip") != nil ? "applepencil.tip" : "applepencil"
    }
}
#elseif os(macOS)
import SwiftUI

/// A drag that starts at mouse-down (clicks included), in the view's own
/// coordinates. The same shape as iOS's, so the edit view uses either.
struct CanvasTouches: Gesture {
    struct Touch {
        var start: CGPoint
        var location: CGPoint
        var isPencil: Bool { false }
        var distance: CGFloat { hypot(location.x - start.x, location.y - start.y) }
    }

    var onChanged: (Touch) -> Void
    var onEnded: (Touch) -> Void
    var onCancelled: () -> Void

    var body: some Gesture {
        DragGesture(minimumDistance: 0, coordinateSpace: .local)
            .onChanged { onChanged(Touch(start: $0.startLocation, location: $0.location)) }
            .onEnded { onEnded(Touch(start: $0.startLocation, location: $0.location)) }
    }
}

enum ApplePencil {
    @MainActor static var likely: Bool { false }
    static func penSymbol(pencil: Bool) -> String { "scribble" }
}
#endif
