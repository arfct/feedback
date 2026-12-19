import AppKit

/// A borderless window over one screen that takes the mouse and keys while a
/// capture target is chosen. It is this app's own, so every filter leaves it out.
final class OverlayWindow: NSWindow {
    init(screen: NSScreen, view: NSView) {
        super.init(contentRect: screen.frame, styleMask: [.borderless], backing: .buffered, defer: false)
        setFrame(screen.frame, display: false)
        isOpaque = false
        backgroundColor = .clear
        level = .screenSaver
        hasShadow = false
        ignoresMouseEvents = false
        acceptsMouseMovedEvents = true
        isReleasedWhenClosed = false
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        contentView = view
    }

    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}

/// Highlights a window to capture: the recorded app's front window first, then
/// whichever window is under the pointer. Click to capture it, Return captures
/// the highlighted one, Escape cancels.
@MainActor
final class WindowChooser {
    struct Candidate {
        var id: CGWindowID
        /// Window server coordinates.
        var frame: CGRect
        var appName: String
    }

    private let candidates: [Candidate]
    private var selected: CGWindowID
    private var windows: [OverlayWindow] = []
    private var views: [ChooserView] = []
    private var continuation: CheckedContinuation<CGWindowID?, Never>?

    init(candidates: [Candidate], preselected: CGWindowID) {
        self.candidates = candidates
        self.selected = preselected
    }

    func run() async -> CGWindowID? {
        await withCheckedContinuation { continuation in
            self.continuation = continuation
            show()
        }
    }

    private func show() {
        for screen in NSScreen.screens {
            let view = ChooserView(frame: CGRect(origin: .zero, size: screen.frame.size))
            view.screenFrame = screen.frame
            view.onMove = { [weak self] point in self?.hover(point) }
            view.onClick = { [weak self] point in
                self?.hover(point)
                self?.finish(self?.selected)
            }
            view.onKey = { [weak self] key in
                guard let self else { return }
                switch key {
                case .confirm: finish(selected)
                case .cancel: finish(nil)
                }
            }
            let window = OverlayWindow(screen: screen, view: view)
            windows.append(window)
            views.append(view)
            window.orderFrontRegardless()
        }
        NSApp.activate()
        windows.first { $0.screen == NSScreen.main }?.makeKey() ?? windows.first?.makeKey()
        NSCursor.pointingHand.push()
        update()
    }

    /// `point` in AppKit global coordinates.
    private func hover(_ point: CGPoint) {
        let cg = CGPoint(x: point.x, y: (NSScreen.screens.first?.frame.height ?? 0) - point.y)
        if let hit = candidates.first(where: { $0.frame.contains(cg) }), hit.id != selected {
            selected = hit.id
            update()
        }
    }

    private func update() {
        guard let candidate = candidates.first(where: { $0.id == selected }) else { return }
        let rect = ScreenCapturer.appKitRect(fromCG: candidate.frame)
        for view in views {
            view.highlight = rect
            view.label = candidate.appName.isEmpty ? "Click a window to capture it" : "\(candidate.appName): click to capture, Esc to cancel"
            view.needsDisplay = true
        }
    }

    private func finish(_ id: CGWindowID?) {
        NSCursor.pop()
        windows.forEach { $0.orderOut(nil) }
        windows = []
        views = []
        continuation?.resume(returning: id)
        continuation = nil
    }
}

enum OverlayKey { case confirm, cancel }

class OverlayView: NSView {
    var screenFrame: CGRect = .zero
    var onKey: ((OverlayKey) -> Void)?

    override var acceptsFirstResponder: Bool { true }
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }

    override func viewDidMoveToWindow() {
        guard let window else { return }
        window.makeFirstResponder(self)
        addTrackingArea(NSTrackingArea(rect: .zero, options: [.mouseMoved, .activeAlways, .inVisibleRect], owner: self))
    }

    override func keyDown(with event: NSEvent) {
        switch Int(event.keyCode) {
        case 53: onKey?(.cancel)
        case 36, 76: onKey?(.confirm)
        default: super.keyDown(with: event)
        }
    }

    func global(_ event: NSEvent) -> CGPoint {
        let local = convert(event.locationInWindow, from: nil)
        return CGPoint(x: local.x + screenFrame.minX, y: local.y + screenFrame.minY)
    }

    /// Draws a pill with `text` centred near the top of `rect` (local coordinates).
    func drawLabel(_ text: String, in rect: CGRect) {
        let attributes: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 13, weight: .medium), .foregroundColor: NSColor.white]
        let size = (text as NSString).size(withAttributes: attributes)
        var pill = CGRect(x: rect.midX - size.width / 2 - 12, y: rect.maxY - size.height - 28, width: size.width + 24, height: size.height + 12)
        pill.origin.x = max(bounds.minX + 8, min(pill.origin.x, bounds.maxX - pill.width - 8))
        pill.origin.y = max(bounds.minY + 8, min(pill.origin.y, bounds.maxY - pill.height - 8))
        NSColor.black.withAlphaComponent(0.72).setFill()
        NSBezierPath(roundedRect: pill, xRadius: pill.height / 2, yRadius: pill.height / 2).fill()
        (text as NSString).draw(at: CGPoint(x: pill.minX + 12, y: pill.minY + 6), withAttributes: attributes)
    }
}

final class ChooserView: OverlayView {
    var highlight: CGRect?
    var label = ""
    var onMove: ((CGPoint) -> Void)?
    var onClick: ((CGPoint) -> Void)?

    override func mouseMoved(with event: NSEvent) { onMove?(global(event)) }
    override func mouseDown(with event: NSEvent) { onClick?(global(event)) }

    override func draw(_ dirtyRect: NSRect) {
        guard let highlight else { return }
        let local = highlight.offsetBy(dx: -screenFrame.minX, dy: -screenFrame.minY)
        guard local.intersects(bounds) else { return }
        NSColor.controlAccentColor.withAlphaComponent(0.22).setFill()
        let path = NSBezierPath(roundedRect: local, xRadius: 12, yRadius: 12)
        path.fill()
        NSColor.controlAccentColor.setStroke()
        path.lineWidth = 3
        path.stroke()
        drawLabel(label, in: local.intersection(bounds))
    }
}

/// A full-screen overlay to drag out a region. Escape cancels.
@MainActor
final class RegionSelector {
    private var windows: [OverlayWindow] = []
    private var views: [RegionView] = []
    private var start: CGPoint?
    private var continuation: CheckedContinuation<CGRect?, Never>?

    /// The region in AppKit global coordinates, within one screen.
    func run() async -> CGRect? {
        await withCheckedContinuation { continuation in
            self.continuation = continuation
            show()
        }
    }

    private func show() {
        for screen in NSScreen.screens {
            let view = RegionView(frame: CGRect(origin: .zero, size: screen.frame.size))
            view.screenFrame = screen.frame
            view.onDown = { [weak self] point in self?.start = point; self?.update(point) }
            view.onDrag = { [weak self] point in self?.update(point) }
            view.onUp = { [weak self] point in self?.end(point) }
            view.onKey = { [weak self] key in if key == .cancel { self?.finish(nil) } }
            let window = OverlayWindow(screen: screen, view: view)
            windows.append(window)
            views.append(view)
            window.orderFrontRegardless()
        }
        NSApp.activate()
        windows.first?.makeKey()
        NSCursor.crosshair.push()
    }

    private func rect(to point: CGPoint) -> CGRect? {
        guard let start else { return nil }
        return CGRect(x: min(start.x, point.x), y: min(start.y, point.y), width: abs(point.x - start.x), height: abs(point.y - start.y))
    }

    private func update(_ point: CGPoint) {
        let selection = rect(to: point)
        for view in views {
            view.selection = selection
            view.needsDisplay = true
        }
    }

    private func end(_ point: CGPoint) {
        guard let selection = rect(to: point), selection.width >= 8, selection.height >= 8 else {
            start = nil
            update(point)
            return
        }
        // One display per capture: the one holding the region's centre, clipped to it.
        let centre = CGPoint(x: selection.midX, y: selection.midY)
        guard let screen = NSScreen.screens.first(where: { $0.frame.contains(centre) }) else { return finish(nil) }
        finish(selection.intersection(screen.frame).integral)
    }

    private func finish(_ result: CGRect?) {
        NSCursor.pop()
        windows.forEach { $0.orderOut(nil) }
        windows = []
        views = []
        continuation?.resume(returning: result)
        continuation = nil
    }
}

final class RegionView: OverlayView {
    var selection: CGRect?
    var onDown: ((CGPoint) -> Void)?
    var onDrag: ((CGPoint) -> Void)?
    var onUp: ((CGPoint) -> Void)?

    override func mouseDown(with event: NSEvent) { onDown?(global(event)) }
    override func mouseDragged(with event: NSEvent) { onDrag?(global(event)) }
    override func mouseUp(with event: NSEvent) { onUp?(global(event)) }

    override func draw(_ dirtyRect: NSRect) {
        let dim = NSBezierPath(rect: bounds)
        if let selection {
            let local = selection.offsetBy(dx: -screenFrame.minX, dy: -screenFrame.minY)
            dim.append(NSBezierPath(rect: local).reversed)
            NSColor.black.withAlphaComponent(0.35).setFill()
            dim.fill()
            NSColor.white.setStroke()
            let border = NSBezierPath(rect: local.insetBy(dx: -0.5, dy: -0.5))
            border.lineWidth = 1
            border.stroke()
            if local.intersects(bounds) {
                drawLabel("\(Int(selection.width)) × \(Int(selection.height))", in: CGRect(x: local.minX, y: local.minY - 40, width: local.width, height: 40))
            }
        } else {
            NSColor.black.withAlphaComponent(0.25).setFill()
            dim.fill()
            drawLabel("Drag to select a region, Esc to cancel", in: bounds)
        }
    }
}
