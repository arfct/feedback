#if os(iOS)
import SwiftUI
import UIKit

/// Captures the app's own window: no screen-recording or Photos permission.
@MainActor
enum WindowCapture {
    /// The app's own window to capture: the key window, never the floating
    /// button's, the sheet's or Feedback settings'.
    static func appWindow() -> UIWindow? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first else { return nil }
        let candidates = [scene.keyWindow].compactMap { $0 } + scene.windows.filter { !$0.isHidden && $0.windowLevel == .normal }
        return candidates.first { !isOurs($0) }
    }

    /// RevisionKit's own windows, which no capture may draw.
    static func isOurs(_ window: UIWindow) -> Bool {
        window is PassthroughWindow || Feedback.presenter.owns(window) || Feedback.pencil.owns(window) || FeedbackSettingsPresenter.shared.owns(window)
    }

    /// Draws `window` alone. `drawHierarchy` renders that window's own views,
    /// never the windows above it, so the floating button (its own
    /// `PassthroughWindow`), its menu and badge are never in the image,
    /// wherever they are: resting, dragged, flying off, or mid-entrance.
    static func capture(_ window: UIWindow) -> UIImage {
        assert(!isOurs(window), "RevisionKit never captures its own windows")
        let format = UIGraphicsImageRendererFormat(for: window.traitCollection)
        format.scale = window.traitCollection.displayScale
        format.opaque = true
        let bounds = window.bounds
        // The renderer draws synchronously on this thread.
        return UIGraphicsImageRenderer(bounds: bounds, format: format).image { _ in
            MainActor.assumeIsolated { _ = window.drawHierarchy(in: bounds, afterScreenUpdates: false) }
        }
    }
}

/// Shows the sheet in its own window above the app, so the app's own
/// presentations are left alone, and puts the app's key window back after.
@MainActor
final class FeedbackPresenter {
    private var window: UIWindow?
    private weak var previousKey: UIWindow?
    var nextScript: FeedbackDebugScript?

    var isPresenting: Bool { window != nil }

    func owns(_ candidate: UIWindow) -> Bool { candidate === window }

    func present(reason: String) {
        guard window == nil else {
            log.info("\(reason, privacy: .public) ignored: the sheet is already open")
            return
        }
        guard let config = Feedback.configuration else {
            log.error("Feedback.present() before Feedback.configure(product:)")
            return
        }
        guard let key = WindowCapture.appWindow(), let scene = key.windowScene else {
            log.error("no window to capture")
            return
        }
        let tray = Feedback.tray
        var select: Int?
        if tray.isFull {
            log.info("\(reason, privacy: .public): the tray is full (\(tray.count, privacy: .public)); opening on it without a capture")
        } else {
            // The capture happens before anything of the sheet is on screen.
            tray.add(FeedbackTray.Shot(image: WindowCapture.capture(key), capturedAt: Date(), route: Feedback.route?()))
            select = tray.count - 1
        }
        show(over: key, scene: scene, config: config, select: select, reason: reason)
    }

    /// Opens the sheet on the tray as it is; with an empty tray, as `present`.
    func presentTray(reason: String) {
        guard Feedback.tray.count > 0 else { return present(reason: reason) }
        guard window == nil else {
            log.info("\(reason, privacy: .public) ignored: the sheet is already open")
            return
        }
        guard let config = Feedback.configuration else {
            log.error("Feedback.presentScreenshots() before Feedback.configure(product:)")
            return
        }
        guard let key = WindowCapture.appWindow(), let scene = key.windowScene else {
            log.error("no window to show the sheet over")
            return
        }
        show(over: key, scene: scene, config: config, select: nil, reason: reason)
    }

    /// Opens the sheet on a screen Apple Pencil has already drawn on.
    func present(_ shot: FeedbackTray.Shot, over key: UIWindow, strokes: [InkStroke], listener: FeedbackListener?) -> Bool {
        guard window == nil, let config = Feedback.configuration, let scene = key.windowScene, Feedback.tray.add(shot) else { return false }
        show(over: key, scene: scene, config: config, select: Feedback.tray.count - 1, reason: "pencil", strokes: strokes, listener: listener)
        return true
    }

    private func show(over key: UIWindow, scene: UIWindowScene, config: Feedback.Configuration, select: Int?, reason: String, strokes: [InkStroke] = [], listener: FeedbackListener? = nil) {
        let corner = Feedback.screenCornerRadius ?? DisplayCorner.radius(of: key.windowScene?.screen)
        let script = nextScript
        nextScript = nil
        let model = FeedbackSheetModel(
            tray: Feedback.tray,
            select: select,
            relay: config.relay,
            tokens: config.tokens,
            route: Feedback.route?(),
            insets: key.safeAreaInsets,
            cornerRadius: corner,
            script: script
        )
        for stroke in strokes {
            model.draft.addInk(FeedbackMarkup(tool: .pen, points: stroke.points), start: stroke.start, end: stroke.end)
        }
        if let listener { model.listener = listener }
        model.onClose = { [weak self] in self?.dismiss() }
        model.submit = Feedback.submit
        model.options = Feedback.options
        let host = UIHostingController(rootView: FeedbackSheetView(model: model))
        host.view.backgroundColor = .clear
        let overlay = UIWindow(windowScene: scene)
        overlay.windowLevel = .alert + 1
        // UIKit's tint reaches what SwiftUI's doesn't: the keyboard's return key, menus, alerts.
        overlay.tintColor = .label
        overlay.rootViewController = host
        overlay.overrideUserInterfaceStyle = key.overrideUserInterfaceStyle
        previousKey = key
        window = overlay
        Feedback.button.setCovered(true)
        overlay.makeKeyAndVisible()
        let screenshot = model.screenshot
        log.info("sheet opened by \(reason, privacy: .public) screenshots=\(model.shots.count, privacy: .public) selected=\(model.draft.selected, privacy: .public) screenshot=\(Int(screenshot.size.width * screenshot.scale), privacy: .public)x\(Int(screenshot.size.height * screenshot.scale), privacy: .public) cornerRadius=\(Double(corner), privacy: .public)\(Feedback.screenCornerRadius == nil ? "" : " (override)", privacy: .public)")
    }

    func dismiss() {
        guard let window else { return }
        UIView.animate(withDuration: 0.2, animations: { window.alpha = 0 }, completion: { _ in
            window.isHidden = true
            window.rootViewController = nil
        })
        self.window = nil
        previousKey?.makeKey()
        Feedback.button.setCovered(false)
        log.info("sheet closed")
    }
}
#elseif os(macOS)
import AppKit
import SwiftUI

/// Captures one of the app's own windows as AppKit draws it, title bar
/// included: no screen-recording permission.
@MainActor
enum WindowCapture {
    static func capture(_ window: NSWindow) -> NSImage? {
        // The content view's superview is the window's frame view, which draws the title bar too.
        guard let view = window.contentView?.superview ?? window.contentView else { return nil }
        let bounds = view.bounds
        guard bounds.width >= 1, bounds.height >= 1,
              let rep = view.bitmapImageRepForCachingDisplay(in: bounds)
        else { return nil }
        view.cacheDisplay(in: bounds, to: rep)
        let image = NSImage(size: bounds.size)
        image.addRepresentation(rep)
        return image
    }
}

/// Shows the sheet in a window of its own, in front of the window it
/// captured, and makes that window key again after.
@MainActor
final class FeedbackPresenter: NSObject, NSWindowDelegate {
    private var window: NSWindow?
    private var model: FeedbackSheetModel?
    private weak var previousKey: NSWindow?
    var nextScript: FeedbackDebugScript?

    var isPresenting: Bool { window != nil }

    func present(reason: String) {
        present(capturing: nil, reason: reason)
    }

    /// Opens the sheet on the tray as it is; with an empty tray, as `present`.
    func presentTray(reason: String) {
        guard Feedback.tray.count > 0 else { return present(reason: reason) }
        present(capturing: nil, reason: reason, capture: false)
    }

    /// - Parameter target: The window to capture; nil takes the key window,
    ///   else the main window, else the frontmost visible one.
    func present(capturing target: NSWindow?, reason: String, capture: Bool = true) {
        if let window {
            log.info("\(reason, privacy: .public) ignored: the sheet is already open")
            window.makeKeyAndOrderFront(nil)
            return
        }
        guard let config = Feedback.configuration else {
            log.error("Feedback.present() before Feedback.configure(product:)")
            return
        }
        guard let key = target ?? Self.windowToCapture() else {
            log.error("no window to capture")
            return
        }
        let tray = Feedback.tray
        var select: Int?
        if capture && !tray.isFull {
            // The capture happens before anything of the sheet is on screen.
            guard let image = WindowCapture.capture(key) else {
                log.error("the window could not be captured")
                return
            }
            tray.add(FeedbackTray.Shot(image: image, capturedAt: Date(), route: Feedback.route?()))
            select = tray.count - 1
        }
        open(select: select, near: key, screen: key.screen, config: config, reason: reason)
    }

    /// Adds `image` to the tray and opens the sheet on it, for a capture the
    /// app made itself (ScreenCaptureKit) rather than of one of its windows.
    func present(image: CGImage, scale: CGFloat, capturedAt: Date, route: String?, screen: NSScreen?, reason: String) {
        if let window {
            log.info("\(reason, privacy: .public) ignored: the sheet is already open")
            window.makeKeyAndOrderFront(nil)
            return
        }
        guard let config = Feedback.configuration else {
            log.error("Feedback.present(image:) before Feedback.configure(product:)")
            return
        }
        let tray = Feedback.tray
        var select: Int?
        if !tray.isFull {
            let points = NSSize(width: CGFloat(image.width) / max(1, scale), height: CGFloat(image.height) / max(1, scale))
            tray.add(FeedbackTray.Shot(image: NSImage(cgImage: image, size: points), capturedAt: capturedAt, route: route))
            select = tray.count - 1
        }
        open(select: select, near: nil, screen: screen, config: config, reason: reason)
    }

    private func open(select: Int?, near key: NSWindow?, screen: NSScreen?, config: Feedback.Configuration, reason: String) {
        let tray = Feedback.tray
        guard tray.count > 0 else { return }
        let corner = Feedback.screenCornerRadius ?? 0
        let script = nextScript
        nextScript = nil
        let model = FeedbackSheetModel(
            tray: tray,
            select: select,
            relay: config.relay,
            tokens: config.tokens,
            route: Feedback.route?(),
            insets: NSEdgeInsetsZero,
            cornerRadius: corner,
            script: script
        )
        model.onClose = { [weak self, weak model] in
            let kept = model?.kept == true
            self?.dismiss()
            if kept { Feedback.onAddAnother?() }
        }
        model.submit = Feedback.submit
        model.options = Feedback.options
        let screenshot = model.screenshot
        let host = NSHostingController(rootView: FeedbackSheetView(model: model))
        host.sizingOptions = []
        host.sceneBridgingOptions = [.toolbars]
        let frame = Self.frame(for: screenshot.size, on: screen)
        let sheet = NSWindow(contentRect: frame, styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
        sheet.contentViewController = host
        sheet.title = "Send Feedback"
        sheet.titleVisibility = .hidden
        sheet.titlebarAppearsTransparent = true
        sheet.isReleasedWhenClosed = false
        sheet.minSize = NSSize(width: 560, height: 440)
        sheet.appearance = key?.appearance
        sheet.identifier = Feedback.windowIdentifier
        sheet.delegate = self
        sheet.setFrame(sheet.frameRect(forContentRect: frame), display: false)
        previousKey = key
        window = sheet
        self.model = model
        // A menu-bar app may not be active; the sheet comes to the front anyway.
        NSApp.activate()
        sheet.orderFrontRegardless()
        sheet.makeKey()
        log.info("sheet opened by \(reason, privacy: .public) screenshots=\(tray.count, privacy: .public) screenshot=\(screenshot.pixelWidth, privacy: .public)x\(screenshot.pixelHeight, privacy: .public) cornerRadius=\(Double(corner), privacy: .public)")
    }

    func dismiss() {
        window?.close()
    }

    /// "Add another" from outside the sheet: closes it keeping the draft and the tray.
    func setAside() {
        model?.addAnother()
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        model?.requestClose() ?? true
    }

    func windowWillClose(_ notification: Notification) {
        guard window != nil else { return }
        window?.delegate = nil
        window = nil
        // Closed with the window's own button: the report is discarded.
        if model?.kept == false { Feedback.tray.clear() }
        model = nil
        if let previousKey, previousKey.isVisible { previousKey.makeKeyAndOrderFront(nil) }
        log.info("sheet closed")
    }

    static func windowToCapture() -> NSWindow? {
        let candidates = [NSApp.keyWindow, NSApp.mainWindow].compactMap { $0 }
            + NSApp.orderedWindows.filter { $0.isVisible && !$0.isMiniaturized }
        return candidates.first { $0.isVisible && $0.contentView != nil && $0.frame.width > 1 }
    }

    /// Big enough for the screenshot at full size where the screen allows,
    /// centred on the captured window's screen.
    static func frame(for image: CGSize, on screen: NSScreen?) -> CGRect {
        let visible = (screen ?? NSScreen.main)?.visibleFrame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
        let margin: CGFloat = 48, bars: CGFloat = 60
        let maxWidth = visible.width * 0.85, maxHeight = visible.height * 0.85
        let scale = min(1, (maxWidth - margin) / max(1, image.width), (maxHeight - margin - bars) / max(1, image.height))
        let width = min(maxWidth, max(640, image.width * scale + margin))
        let height = min(maxHeight, max(520, image.height * scale + margin + bars))
        return CGRect(x: visible.midX - width / 2, y: visible.midY - height / 2, width: width, height: height).integral
    }
}

extension Feedback {
    /// The sheet's window's identifier, for an app that treats its own windows
    /// by kind, such as a menu-bar app that shows a Dock icon while one is open.
    public static let windowIdentifier = NSUserInterfaceItemIdentifier("com.artifact.revision.window")

    /// Captures `window` and opens the sheet in front of it. `present()`
    /// captures the key window.
    public static func present(capturing window: NSWindow) {
        presenter.present(capturing: window, reason: "present")
    }

    /// Called after "Add another screen" closes the sheet, so an app that
    /// captures other apps can offer its next capture.
    public static var onAddAnother: (@MainActor () -> Void)?

    /// Closes the sheet as "Add another screen" does: the draft and the
    /// screenshots stay for the next `present`. Does nothing when it is closed.
    public static func setAside() {
        presenter.setAside()
    }

    /// Adds a picture the app took itself, such as a ScreenCaptureKit capture
    /// of another app's window, to the report's screenshots (up to five) and
    /// opens the sheet on it in a window of its own, centred on `screen`.
    /// - Parameter scale: Pixels per point of the display it came from.
    public static func present(image: CGImage, scale: CGFloat, capturedAt: Date = Date(), route: String? = nil, screen: NSScreen? = nil) {
        presenter.present(image: image, scale: scale, capturedAt: capturedAt, route: route, screen: screen, reason: "present image")
    }
}
#endif
