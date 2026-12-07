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

    /// What opens the sheet. Defaults to `[.screenshot]`; set `[]` to open it only from your own UI.
    /// On macOS no trigger fires: open it with `present()`.
    public static var triggers: FeedbackTriggers = [.screenshot] {
        didSet { log.info("triggers screenshot=\(triggers.contains(.screenshot), privacy: .public)") }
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
        guard triggers.contains(kind) else { return }
        if presenter.isPresenting {
            log.info("\(reason, privacy: .public) ignored: the sheet is already open")
            return
        }
        presenter.present(reason: reason)
    }
}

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
