#if os(iOS)
import UIKit
import UIKit.UIGestureRecognizerSubclass

/// A stroke drawn over the app before the sheet opened.
struct InkStroke {
    /// Normalized to the screenshot.
    var points: [CGPoint]
    var start: TimeInterval
    var end: TimeInterval
}

/// Sees an Apple Pencil drag on the app's window. A tap or a hold fails, so
/// the app still gets it. Touches of other kinds never reach it.
final class PencilDragRecognizer: UIGestureRecognizer {
    /// How far the tip travels before it is drawing.
    static let threshold: CGFloat = 10
    /// A tip that rests this long is a press for the app.
    static let hold: TimeInterval = 0.4

    var mayBegin: (UIView?) -> Bool = { _ in true }
    private(set) var points: [CGPoint] = []
    private(set) var startTime: TimeInterval = 0
    private(set) var endTime: TimeInterval = 0
    private var tracked: UITouch?

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent) {
        guard tracked == nil, let touch = touches.first, mayBegin(touch.view) else {
            if tracked == nil { state = .failed } else { touches.forEach { ignore($0, for: event) } }
            return
        }
        tracked = touch
        startTime = touch.timestamp
        add(touch, event)
        DispatchQueue.main.asyncAfter(deadline: .now() + Self.hold) { [weak self, weak touch] in
            guard let self, let touch, self.tracked === touch, self.state == .possible else { return }
            self.state = .failed
        }
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let tracked, touches.contains(tracked) else { return }
        add(tracked, event)
        if state != .possible {
            state = .changed
        } else if let a = points.first, let b = points.last, hypot(a.x - b.x, a.y - b.y) > Self.threshold {
            state = .began
        }
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent) {
        guard let tracked, touches.contains(tracked) else { return }
        add(tracked, event)
        state = state == .possible ? .failed : .ended
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent) {
        state = state == .possible ? .failed : .cancelled
    }

    private func add(_ touch: UITouch, _ event: UIEvent) {
        points += (event.coalescedTouches(for: touch) ?? [touch]).map { $0.preciseLocation(in: view) }
        endTime = touch.timestamp
    }

    override func reset() {
        tracked = nil
        points = []
    }

    // The app's own gestures wait until this is known not to be a drawing.
    override func shouldBeRequiredToFail(by other: UIGestureRecognizer) -> Bool { !(other is PencilDragRecognizer) }
    override func canBePrevented(by other: UIGestureRecognizer) -> Bool { false }
}

/// Opens feedback when Apple Pencil starts drawing on the app.
///
/// The screen is captured as the stroke begins and stays under the ink at full
/// size, so the line follows the tip. The sheet opens on it once the Pencil
/// has been up for `rest`.
@MainActor
final class PencilStart: NSObject {
    static let rest: TimeInterval = 1

    private var observer: NSObjectProtocol?
    private var overlay: InkWindow?
    private var opening: Task<Void, Never>?
    private var listener: FeedbackListener?
    /// Lets a finger or the simulator's pointer stand in for Apple Pencil.
    var anyTouch = false

    func owns(_ window: UIWindow) -> Bool { window is InkWindow }

    func startObserving() {
        guard observer == nil else { return }
        observer = NotificationCenter.default.addObserver(forName: UIWindow.didBecomeVisibleNotification, object: nil, queue: .main) { note in
            let window = note.object as? UIWindow
            MainActor.assumeIsolated { if let window { Feedback.pencil.watch(window) } }
        }
        for case let scene as UIWindowScene in UIApplication.shared.connectedScenes { scene.windows.forEach(watch) }
    }

    private func watch(_ window: UIWindow) {
        guard window.windowLevel == .normal, !WindowCapture.isOurs(window),
              !(window.gestureRecognizers ?? []).contains(where: { $0 is PencilDragRecognizer }) else { return }
        let recognizer = PencilDragRecognizer(target: self, action: #selector(drag))
        let kinds: [UITouch.TouchType] = anyTouch ? [.pencil, .direct, .indirectPointer] : [.pencil]
        recognizer.allowedTouchTypes = kinds.map { NSNumber(value: $0.rawValue) }
        recognizer.mayBegin = { [weak self] in self?.mayBegin(on: $0) ?? false }
        window.addGestureRecognizer(recognizer)
    }

    private func mayBegin(on view: UIView?) -> Bool {
        guard Feedback.activeTriggers.contains(.pencil), Feedback.configuration != nil, overlay == nil,
              !Feedback.presenter.isPresenting, !Feedback.tray.isFull else { return false }
        // The app's own canvases and text fields take Apple Pencil themselves.
        let canvas: AnyClass? = NSClassFromString("PKCanvasView")
        var next = view
        while let current = next {
            if current is any UITextInput || canvas.map(current.isKind(of:)) == true { return false }
            if current.interactions.contains(where: { $0 is UIScribbleInteraction }) { return false }
            next = current.superview
        }
        return view.map { Feedback.pencilMayStart?($0) ?? true } ?? true
    }

    @objc private func drag(_ recognizer: PencilDragRecognizer) {
        guard let window = recognizer.view as? UIWindow else { return }
        let stroke = InkStroke(points: recognizer.points, start: recognizer.startTime, end: recognizer.endTime)
        switch recognizer.state {
        case .began:
            begin(over: window)
            overlay?.ink.live = stroke
        case .changed: overlay?.ink.live = stroke
        case .ended: overlay?.ink.commit(stroke)
        case .cancelled, .failed: overlay?.ink.commit(nil)
        default: break
        }
    }

    private func begin(over window: UIWindow) {
        guard overlay == nil, let scene = window.windowScene else { return }
        let shot = FeedbackTray.Shot(image: WindowCapture.capture(window), capturedAt: Date(), route: Feedback.route?())
        let overlay = InkWindow(windowScene: scene)
        overlay.frame = window.frame
        overlay.windowLevel = .alert + 1
        overlay.rootViewController = InkController(image: shot.image)
        overlay.isHidden = false
        self.overlay = overlay
        overlay.ink.onDrawing = { [weak self] drawing in
            self?.opening?.cancel()
            guard !drawing else { return }
            self?.opening = Task {
                try? await Task.sleep(for: .seconds(Self.rest))
                if !Task.isCancelled { self?.open(shot, over: window) }
            }
        }
        if FeedbackPreferences.listens, FeedbackListener.isOffered, FeedbackListener.isAllowed {
            listener = FeedbackListener()
            listener?.start()
        }
        log.info("pencil drawing started feedback")
    }

    private func open(_ shot: FeedbackTray.Shot, over window: UIWindow) {
        guard let overlay else { return }
        let size = overlay.bounds.size
        let strokes = overlay.ink.strokes.map { stroke in
            InkStroke(points: stroke.points.map { CGPoint(x: min(1, max(0, $0.x / size.width)), y: min(1, max(0, $0.y / size.height))) }, start: stroke.start, end: stroke.end)
        }
        self.overlay = nil
        let listener = listener
        self.listener = nil
        if strokes.isEmpty || !Feedback.presenter.present(shot, over: window, strokes: strokes, listener: listener) {
            listener?.cancel()
        }
        // The sheet fades in over the ink; then the ink goes.
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            overlay.isHidden = true
            overlay.rootViewController = nil
        }
    }
}

/// Holds the captured screen and the ink over the app until the sheet opens.
final class InkWindow: UIWindow {
    override var canBecomeKey: Bool { false }
    var ink: InkView { (rootViewController as! InkController).ink }
}

final class InkController: UIViewController {
    let ink: InkView

    init(image: UIImage) {
        ink = InkView(image: image)
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func loadView() { view = ink }
}

/// Draws the strokes, and takes the ones after the first.
final class InkView: UIView {
    private(set) var strokes: [InkStroke] = []
    var live: InkStroke? {
        didSet {
            if oldValue == nil, live != nil { onDrawing(true) }
            draw()
        }
    }
    var onDrawing: (Bool) -> Void = { _ in }
    private let ink = CAShapeLayer()
    private var tracked: UITouch?

    init(image: UIImage) {
        super.init(frame: .zero)
        layer.contents = image.cgImage
        ink.fillColor = nil
        ink.strokeColor = FeedbackImageEncoder.ink
        ink.lineCap = .round
        ink.lineJoin = .round
        ink.lineWidth = FeedbackImageEncoder.weight(forWidth: image.pixelWidth) / image.scale
        layer.addSublayer(ink)
        accessibilityLabel = "Drawing feedback"
    }

    required init?(coder: NSCoder) { fatalError() }

    /// Ends the stroke, keeping it unless it is nil.
    func commit(_ stroke: InkStroke?) {
        if let stroke { strokes.append(stroke) }
        live = nil
        onDrawing(false)
    }

    private func draw() {
        let path = CGMutablePath()
        for stroke in strokes + [live].compactMap({ $0 }) { path.addLines(between: stroke.points) }
        ink.path = path
    }

    override func touchesBegan(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard tracked == nil, live == nil, let touch = touches.first else { return }
        tracked = touch
        live = InkStroke(points: [touch.preciseLocation(in: self)], start: touch.timestamp, end: touch.timestamp)
    }

    override func touchesMoved(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let tracked, touches.contains(tracked), var stroke = live else { return }
        stroke.points += (event?.coalescedTouches(for: tracked) ?? [tracked]).map { $0.preciseLocation(in: self) }
        stroke.end = tracked.timestamp
        live = stroke
    }

    override func touchesEnded(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let tracked, touches.contains(tracked) else { return }
        self.tracked = nil
        commit(live.flatMap { $0.points.count > 1 ? $0 : nil })
    }

    override func touchesCancelled(_ touches: Set<UITouch>, with event: UIEvent?) {
        guard let tracked, touches.contains(tracked) else { return }
        self.tracked = nil
        commit(nil)
    }
}
#endif
