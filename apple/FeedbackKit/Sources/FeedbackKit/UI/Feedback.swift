#if os(iOS) || os(macOS)
import OSLog
import SwiftUI
#if os(iOS)
import UIKit
#endif

/// What opens the sheet besides the app's own `Feedback.present()` calls.
public struct FeedbackTriggers: OptionSet, Sendable {
    public let rawValue: Int
    public init(rawValue: Int) { self.rawValue = rawValue }

    /// The tester takes a screenshot (side button + volume up). The sheet
    /// captures the app's own window right away; it never reads the system
    /// screenshot and needs no Photos access. On by default on iOS. macOS
    /// doesn't tell an app about screenshots, so there it does nothing.
    public static let screenshot = FeedbackTriggers(rawValue: 1 << 0)

    /// The tester shakes the phone. Each shake captures the app's window,
    /// without the floating button, as `Feedback.lastShakeScreenshot`. It doesn't open the sheet: it puts the
    /// floating feedback button over the app, which stays until it's hidden.
    /// Tapping the button opens its menu: take a screenshot (the sheet, as
    /// from `Feedback.present()`), Feedback settings, or hide the button.
    /// On by default on iOS; macOS has no shake.
    public static let shake = FeedbackTriggers(rawValue: 1 << 1)
}

let log = Logger(subsystem: "com.artifact.feedback", category: "FeedbackKit")

/// The feedback sheet's entry point.
///
/// ```swift
/// Feedback.configure(product: "menagerie")   // screenshots open the sheet from now on
/// Feedback.present()                         // from your own button
/// ```
@MainActor
public enum Feedback {
    struct Configuration {
        var relay: FeedbackRelay
        var tokens: any FeedbackTokenStore
    }

    static var configuration: Configuration?
    static let presenter = FeedbackPresenter()
    static var observers: [NSObjectProtocol] = []

    /// The ways in the app offers. Defaults to `[.screenshot, .shake]`; set `[]` to open the sheet
    /// only from your own UI. Testers can turn either off for themselves in Feedback settings
    /// (`activeTriggers`). On macOS no trigger fires: open it with `present()`.
    public static var triggers: FeedbackTriggers = [.screenshot, .shake] {
        didSet { log.info("triggers screenshot=\(triggers.contains(.screenshot), privacy: .public) shake=\(triggers.contains(.shake), privacy: .public)") }
    }

    /// `triggers` less the ones the tester turned off in Feedback settings.
    public static var activeTriggers: FeedbackTriggers {
        #if os(iOS)
        triggers.subtracting(FeedbackPreferences.disabledTriggers)
        #else
        triggers
        #endif
    }

    /// The app's current screen, sent as the report's `route`, such as `/settings`.
    public static var route: (@MainActor () -> String?)?

    /// The screen's corner radius in points, for rounding the screenshot on the
    /// sheet. nil reads it from the device (0 on square-cornered screens).
    public static var screenCornerRadius: CGFloat?

    /// Whether the sheet is open.
    public static var isPresented: Bool { presenter.isPresenting }

    /// Sets the product id the relay files under (a key of its `PRODUCTS`) and
    /// starts listening for the triggers. Call once at launch.
    public static func configure(
        product: String,
        relay: URL = FeedbackRelay.defaultURL,
        tokenStore: (any FeedbackTokenStore)? = nil
    ) {
        configuration = Configuration(
            relay: FeedbackRelay(product: product, baseURL: relay),
            tokens: tokenStore ?? KeychainTokenStore(relay: relay)
        )
        startObserving()
        log.info("configured product=\(product, privacy: .public) relay=\(relay.absoluteString, privacy: .public)")
    }

    /// Captures the key window and opens the sheet over it.
    public static func present() {
        presenter.present(reason: "present")
    }

    /// Closes the sheet without sending.
    public static func dismiss() {
        presenter.dismiss()
    }

    static func startObserving() {
        #if os(iOS)
        guard observers.isEmpty else { return }
        let center = NotificationCenter.default
        observers.append(center.addObserver(forName: UIApplication.userDidTakeScreenshotNotification, object: nil, queue: .main) { _ in
            MainActor.assumeIsolated { trigger(.screenshot, reason: "screenshot") }
        })
        #endif
    }

    static func trigger(_ kind: FeedbackTriggers, reason: String) {
        guard activeTriggers.contains(kind) else { return }
        if presenter.isPresenting {
            log.info("\(reason, privacy: .public) ignored: the sheet is already open")
            return
        }
        #if os(iOS)
        if kind == .shake {
            if !button.shown { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
            // Captured before the button appears; the capture never draws its window anyway.
            if let image = captureScreen() {
                let shot = FeedbackShakeScreenshot(image: image, capturedAt: Date(), route: route?())
                lastShakeScreenshot = shot
                log.info("\(reason, privacy: .public) captured \(Int(image.size.width * image.scale), privacy: .public)x\(Int(image.size.height * image.scale), privacy: .public)")
                onShakeScreenshot?(shot)
            }
            button.show()
            return
        }
        #endif
        presenter.present(reason: reason)
    }
}

#if os(iOS)
/// The app's window as it was when the tester shook the phone, without the floating button.
public struct FeedbackShakeScreenshot: @unchecked Sendable {
    public let image: UIImage
    public let capturedAt: Date
    /// `Feedback.route` at the time.
    public let route: String?
}

extension Feedback {
    static let button = FloatingButtonController()

    /// Whether the floating feedback button is over the app.
    public static var isButtonShown: Bool { button.shown }

    /// Captures the app's window without the floating button or its menu,
    /// which live in a window of their own. Nil when there's no window.
    public static func captureScreen() -> UIImage? {
        guard let window = WindowCapture.appWindow() else {
            log.error("no window to capture")
            return nil
        }
        return WindowCapture.capture(window)
    }

    /// The window as it was at the last shake, without the button; nil until a shake. Kept in memory only.
    public private(set) static var lastShakeScreenshot: FeedbackShakeScreenshot?

    /// Called with each shake's capture.
    public static var onShakeScreenshot: (@MainActor (FeedbackShakeScreenshot) -> Void)?

    /// Puts the floating feedback button over the app, as a shake does.
    public static func showButton() { button.show() }

    /// Takes the floating feedback button away until the next shake or `showButton()`.
    public static func hideButton() { button.hide() }

    /// Opens Feedback settings: which ways in are on for this tester, the
    /// floating button, the GitHub sign-in, and the product and relay.
    public static func presentSettings() {
        guard let configuration else {
            log.error("Feedback.presentSettings() before Feedback.configure(product:)")
            return
        }
        FeedbackSettingsPresenter.shared.present(config: configuration)
    }
}
#endif

/// Scripted states for screenshots and end-to-end runs. Apps compile this in DEBUG only.
@_spi(Debug)
public struct FeedbackDebugScript: Sendable {
    public enum Step: Sendable { case edit, confirm }

    /// Comments and drawings to start with; a focused comment opens its bubble with the keyboard up.
    public var draft: FeedbackDraft?
    public var message: String?
    public var step: Step = .edit
    /// Overrides the relay's review mode.
    public var mode: FeedbackReviewMode?
    /// Shows the device-code sign-in state with a made-up code (no request is made).
    public var sampleSignIn = false
    /// Goes to the confirmation step and sends.
    public var autoSend = false
    /// Opens on the sent step with this receipt. Nothing is sent.
    public var sentReceipt: FeedbackReceipt?

    public init() {}
}

@_spi(Debug)
extension Feedback {
    /// Used by the next presentation, whatever opens it.
    public static var nextDebugScript: FeedbackDebugScript? {
        get { presenter.nextScript }
        set { presenter.nextScript = newValue }
    }

    #if os(iOS)
    /// Posts `userDidTakeScreenshotNotification`, which `simctl io screenshot` doesn't.
    public static func simulateScreenshot() {
        log.info("simulating a screenshot")
        NotificationCenter.default.post(name: UIApplication.userDidTakeScreenshotNotification, object: UIApplication.shared)
    }

    /// Runs the shake trigger as if the phone had been shaken.
    public static func simulateShake() {
        log.info("simulating a shake")
        trigger(.shake, reason: "simulated shake")
    }

    /// Shows the floating button with its menu open.
    public static func openButtonMenu() {
        button.openMenu()
    }
    #endif
}

// MARK: - SwiftUI

/// A "Send feedback" row for a settings screen.
public struct FeedbackButton: View {
    let title: LocalizedStringKey

    public init(_ title: LocalizedStringKey = "Send feedback") {
        self.title = title
    }

    public var body: some View {
        Button {
            Feedback.present()
        } label: {
            Label(title, systemImage: "exclamationmark.bubble")
        }
    }
}
#endif
