#if canImport(UIKit)
import SwiftUI
import UIKit

/// Captures the app's own window: no screen-recording or Photos permission.
@MainActor
enum WindowCapture {
    static func capture(_ window: UIWindow) -> UIImage {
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

    func present(reason: String) {
        guard window == nil else {
            log.info("\(reason, privacy: .public) ignored: the sheet is already open")
            return
        }
        guard let config = Feedback.configuration else {
            log.error("Feedback.present() before Feedback.configure(product:)")
            return
        }
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        guard let scene = scenes.first(where: { $0.activationState == .foregroundActive }) ?? scenes.first,
              let key = scene.keyWindow ?? scene.windows.first(where: { !$0.isHidden })
        else {
            log.error("no window to capture")
            return
        }
        // The capture happens before anything of the sheet is on screen.
        let screenshot = WindowCapture.capture(key)
        let corner = Feedback.screenCornerRadius ?? DisplayCorner.radius(of: key.windowScene?.screen)
        let script = nextScript
        nextScript = nil
        let model = FeedbackSheetModel(
            screenshot: screenshot,
            relay: config.relay,
            tokens: config.tokens,
            route: Feedback.route?(),
            insets: key.safeAreaInsets,
            cornerRadius: corner,
            script: script
        )
        model.onClose = { [weak self] in self?.dismiss() }
        let host = UIHostingController(rootView: FeedbackSheetView(model: model))
        host.view.backgroundColor = .clear
        let overlay = UIWindow(windowScene: scene)
        overlay.windowLevel = .alert + 1
        // UIKit's tint reaches what SwiftUI's doesn't: the keyboard's return key, menus, alerts.
        overlay.tintColor = .feedbackRed
        overlay.rootViewController = host
        overlay.overrideUserInterfaceStyle = key.overrideUserInterfaceStyle
        previousKey = key
        window = overlay
        overlay.makeKeyAndVisible()
        log.info("sheet opened by \(reason, privacy: .public) screenshot=\(Int(screenshot.size.width * screenshot.scale), privacy: .public)x\(Int(screenshot.size.height * screenshot.scale), privacy: .public) cornerRadius=\(Double(corner), privacy: .public)\(Feedback.screenCornerRadius == nil ? "" : " (override)", privacy: .public)")
    }

    func dismiss() {
        guard let window else { return }
        UIView.animate(withDuration: 0.2, animations: { window.alpha = 0 }, completion: { _ in
            window.isHidden = true
            window.rootViewController = nil
        })
        self.window = nil
        previousKey?.makeKey()
        log.info("sheet closed")
    }
}
#endif
