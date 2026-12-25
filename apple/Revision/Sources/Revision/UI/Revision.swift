#if os(iOS) || os(macOS)
import OSLog
import SwiftUI
#if os(iOS)
import UIKit
#endif

/// What opens the sheet besides the app's own `Revision.present()` calls.
public struct RevisionTriggers: OptionSet, Sendable {
    public let rawValue: Int
    public init(rawValue: Int) { self.rawValue = rawValue }

    /// The tester takes a screenshot (side button + volume up). The sheet
    /// captures the app's own window right away; it never reads the system
    /// screenshot and needs no Photos access. On by default on iOS. macOS
    /// doesn't tell an app about screenshots, so there it does nothing.
    public static let screenshot = RevisionTriggers(rawValue: 1 << 0)

    /// The tester shakes the phone. Each shake captures the app's window,
    /// without the floating button, into `Revision.screenshots` (up to five).
    /// It doesn't open the sheet: it puts the floating feedback button over
    /// the app, which stays until it's hidden. Tapping the button opens its
    /// menu: add this screen, send feedback (the sheet on the collected
    /// screenshots), Feedback settings, or hide the button. With five
    /// collected, a shake opens the menu instead of capturing.
    /// On by default on iOS; macOS has no shake.
    public static let shake = RevisionTriggers(rawValue: 1 << 1)

    /// The tester draws on any screen with Apple Pencil. The screen is captured
    /// as the stroke begins and the sheet opens on it with the drawing. Pencil
    /// taps and holds still reach the app; Pencil drags no longer scroll it.
    /// Text fields and `PKCanvasView` keep their Pencil input, and
    /// `Revision.pencilMayStart` excludes other views. Off by default; iOS only.
    public static let pencil = RevisionTriggers(rawValue: 1 << 2)
}

let log = Logger(subsystem: "com.artifact.revision", category: "Revision")

/// The feedback sheet's entry point.
///
/// ```swift
/// Revision.configure()   // screenshots open the sheet from now on; the relay is in Info.plist
/// Revision.present()     // from your own button
/// ```
@MainActor
public enum Revision {
    struct Configuration {
        var relay: RevisionRelay
        var tokens: any RevisionTokenStore
    }

    static var configuration: Configuration?
    static let presenter = RevisionPresenter()
    static let tray = RevisionTray()
    static var observers: [NSObjectProtocol] = []

    /// The accent the sheet's markers and filled buttons take, and the colour drawn on it.
    /// Defaults to Revision lime and ink. Set it before the sheet or the button first shows.
    public static var theme = RevisionTheme()

    /// The ways in the app offers. Defaults to `[.screenshot, .shake]`; set `[]` to open the sheet
    /// only from your own UI. Testers can turn either off for themselves in Feedback settings
    /// (`activeTriggers`). On macOS no trigger fires: open it with `present()`.
    public static var triggers: RevisionTriggers = [.screenshot, .shake] {
        didSet { log.info("triggers screenshot=\(triggers.contains(.screenshot), privacy: .public) shake=\(triggers.contains(.shake), privacy: .public) pencil=\(triggers.contains(.pencil), privacy: .public)") }
    }

    /// `triggers` less the ones the tester turned off in Feedback settings.
    public static var activeTriggers: RevisionTriggers {
        #if os(iOS)
        triggers.subtracting(RevisionPreferences.disabledTriggers)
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

    /// Starts listening for the triggers. Call once at launch. The relay's URL comes from
    /// `RevisionRelay` in the app's Info.plist and the product from `RevisionProduct`; an
    /// argument overrides either. Without a product, the relay finds the one that lists this
    /// app's bundle ID in its `surfaces.bundleIds`. Without a relay, feedback stays off.
    public static func configure(
        product: String? = nil,
        relay: URL? = nil,
        tokenStore: (any RevisionTokenStore)? = nil
    ) {
        let config = RevisionConfig.app
        guard let relay = relay ?? config.relay else {
            log.error("Feedback is off: set RevisionRelay in Info.plist to the relay's URL, or pass relay to Revision.configure")
            return
        }
        let product = product ?? config.product ?? RevisionRelay.productForThisApp
        configuration = Configuration(
            relay: RevisionRelay(product: product, baseURL: relay),
            tokens: tokenStore ?? KeychainTokenStore(relay: relay)
        )
        startObserving()
        log.info("configured product=\(product, privacy: .public) relay=\(relay.absoluteString, privacy: .public)")
    }

    /// Captures the key window into the report's screenshots and opens the
    /// sheet over it, with the new capture selected. With five already
    /// collected it opens on those without capturing.
    public static func present() {
        presenter.present(reason: "present")
    }

    /// Opens the sheet on the screenshots collected so far (shakes, "Add this
    /// screen"); with none, captures the key window first, as `present()`.
    public static func presentScreenshots() {
        presenter.presentTray(reason: "present screenshots")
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
        pencil.startObserving()
        #endif
    }

    static func trigger(_ kind: RevisionTriggers, reason: String) {
        guard activeTriggers.contains(kind) else { return }
        if presenter.isPresenting {
            log.info("\(reason, privacy: .public) ignored: the sheet is already open")
            return
        }
        #if os(iOS)
        if kind == .shake {
            if !button.shown { UIImpactFeedbackGenerator(style: .medium).impactOccurred() }
            if tray.isFull {
                log.info("\(reason, privacy: .public): the tray is full (\(tray.count, privacy: .public)); opening the menu")
                button.openMenu()
                return
            }
            // Captured before the button appears; the capture never draws its window anyway.
            addScreen(reason: reason)
            button.show()
            return
        }
        #endif
        presenter.present(reason: reason)
    }
}

#if os(iOS)
/// The app's window as it was at a shake or "Add this screen", without the floating button.
public struct RevisionShakeScreenshot: @unchecked Sendable {
    public let image: UIImage
    public let capturedAt: Date
    /// `Revision.route` at the time.
    public let route: String?
}

extension Revision {
    static let button = FloatingButtonController()
    static let pencil = PencilStart()

    /// Whether Apple Pencil may start feedback on a view, for apps with a
    /// drawing surface of their own. nil allows every view.
    public static var pencilMayStart: (@MainActor (UIView) -> Bool)?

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

    /// The screenshots collected for the next report, oldest first: one per
    /// shake or "Add this screen", up to `RevisionLimits.maxScreenshots`,
    /// without the button. Kept in memory only, and emptied when the report
    /// is sent or discarded.
    public static var screenshots: [RevisionShakeScreenshot] {
        tray.items.map { RevisionShakeScreenshot(image: $0.image, capturedAt: $0.capturedAt, route: $0.route) }
    }

    /// Captures the app's window without the button into `screenshots`, as a
    /// shake does. Does nothing when five are collected.
    static func addScreen(reason: String) {
        guard !tray.isFull else {
            log.info("\(reason, privacy: .public) ignored: the tray is full (\(tray.count, privacy: .public))")
            return
        }
        guard let image = captureScreen() else { return }
        let shot = RevisionShakeScreenshot(image: image, capturedAt: Date(), route: route?())
        tray.add(RevisionTray.Shot(image: image, capturedAt: shot.capturedAt, route: shot.route))
        log.info("\(reason, privacy: .public) captured \(Int(image.size.width * image.scale), privacy: .public)x\(Int(image.size.height * image.scale), privacy: .public) route=\(shot.route ?? "-", privacy: .public) tray=\(tray.count, privacy: .public)")
        onShakeScreenshot?(shot)
    }

    /// Called with each capture added to `screenshots`.
    public static var onShakeScreenshot: (@MainActor (RevisionShakeScreenshot) -> Void)?

    /// Puts the floating feedback button over the app, as a shake does.
    public static func showButton() { button.show() }

    /// Takes the floating feedback button away until the next shake or `showButton()`.
    public static func hideButton() { button.hide() }

    /// Opens Feedback settings: which ways in are on for this tester, the
    /// floating button, the GitHub sign-in, and the product and relay.
    public static func presentSettings() {
        guard let configuration else {
            log.error("Revision.presentSettings() without a configured relay")
            return
        }
        RevisionSettingsPresenter.shared.present(config: configuration)
    }
}
#endif

/// Scripted states for screenshots and end-to-end runs. Apps compile this in DEBUG only.
@_spi(Debug)
public struct RevisionDebugScript: Sendable {
    public enum Step: Sendable { case edit, confirm }

    /// Comments and drawings to start with; a focused comment opens its bubble with the keyboard up.
    public var draft: RevisionDraft?
    public var message: String?
    public var step: Step = .edit
    /// Overrides the relay's review mode.
    public var mode: RevisionReviewMode?
    /// Shows the device-code sign-in state with a made-up code (no request is made).
    public var sampleSignIn = false
    /// Goes to the confirmation step and sends.
    public var autoSend = false
    /// Words "heard" once the sheet is open, in seconds after it opened.
    public var spoken: [SpokenWord] = []
    /// Drawings made then, with when each began and ended.
    public var ink: [(shape: RevisionMarkup, start: TimeInterval, end: TimeInterval)] = []
    /// Opens on the sent step with this receipt. Nothing is sent.
    public var sentReceipt: RevisionReceipt?

    public init() {}
}

@_spi(Debug)
extension Revision {
    /// Used by the next presentation, whatever opens it.
    public static var nextDebugScript: RevisionDebugScript? {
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

    /// Lets any touch start the `.pencil` trigger. Call before `configure`.
    public static func letAnyTouchDraw() { pencil.anyTouch = true }

    /// Shows the floating button with its menu open.
    public static func openButtonMenu() {
        button.openMenu()
    }

    /// Puts the floating button against `side` ("left" or "right") at
    /// `fraction` of the way down, as a drag that ended there would.
    public static func placeButton(side: String, fraction: Double) {
        button.place(.init(side: FloatingButtonLayout.Side(rawValue: side) ?? .right, fraction: CGFloat(fraction)))
    }

    /// Releases the floating button with this velocity (pt/s), as if the
    /// tester had thrown it: off the screen if it's a throw past an edge.
    public static func flingButton(dx: Double, dy: Double) {
        button.closeMenu()
        button.pendingFling = CGVector(dx: dx, dy: dy)
    }

    /// Closes the floating button's menu, leaving the button.
    public static func closeButtonMenu() {
        button.closeMenu()
    }

    /// Adds the current screen to `screenshots`, as "Add this screen" does.
    public static func addThisScreen() {
        addScreen(reason: "debug add screen")
    }

    /// Empties `screenshots` and any kept draft.
    public static func clearScreenshots() {
        tray.clear()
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
            Revision.present()
        } label: {
            Label(title, systemImage: "exclamationmark.bubble")
        }
    }
}
#endif
