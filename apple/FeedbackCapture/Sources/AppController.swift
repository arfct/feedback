import AppKit
import RevisionKit
import SwiftUI

/// The menu bar app: status item, hotkey, capture, sheet, send.
@MainActor
final class AppController: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let settings = CaptureSettings.shared
    var tokens: any FeedbackTokenStore
    lazy var account = Account(relay: settings.relay, tokens: tokens)
    lazy var sender = ReportSender { [unowned self] in self.relay }
    let capturer = ScreenCapturer()
    let chooser = ModeChooser()
    let permission = PermissionFlow()
    lazy var hotkey = Hotkey { [weak self] in self?.hotkeyPressed() }
    var statusItem: NSStatusItem?
    var busy = false
    var transport: any FeedbackTransport = URLSessionTransport()
    private var signInWindow: NSWindow?
    private var settingsWindow: NSWindow?

    override init() {
        tokens = KeychainTokenStore(relay: CaptureSettings.shared.relay)
        super.init()
    }

    /// Reports name their own product, so the relay's is a placeholder.
    var relay: FeedbackRelay {
        FeedbackRelay(product: "feedback", baseURL: settings.relay, transport: transport)
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        #if DEBUG
        if DemoHook.runIfAsked(self) { return }
        #endif
        start()
    }

    func start() {
        NSApp.setActivationPolicy(.accessory)
        FrontmostTracker.shared.start()
        installStatusItem()
        hotkey.register(settings.shortcut)
        configureKit()
        Feedback.onAddAnother = { [weak self] in self?.hotkeyPressed() }
        sender.onSent = { [weak self] envelope, receipt in self?.recordSent(envelope, receipt) }
        observeWindows()
        log.info("started relay=\(self.settings.relay.absoluteString, privacy: .public)")
    }

    func configureKit() {
        Feedback.configure(product: "feedback", relay: settings.relay, tokenStore: tokens)
        Feedback.submit = { [weak self] submission throws(FeedbackError) in
            guard let self else { throw .invalidReport("Feedback Capture quit.") }
            return try await self.sender.submit(submission)
        }
    }

    // MARK: Status item and menu

    func installStatusItem() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        item.button?.image = NSImage(systemSymbolName: "text.bubble", accessibilityDescription: "Feedback Capture")
        let menu = NSMenu()
        menu.delegate = self
        item.menu = menu
        statusItem = item
        menuNeedsUpdate(menu)
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        buildMenu(menu)
    }

    func buildMenu(_ menu: NSMenu) {
        menu.removeAllItems()
        for mode in CaptureMode.allCases {
            let item = NSMenuItem(title: mode.title, action: #selector(captureFromMenu(_:)), keyEquivalent: "")
            item.representedObject = mode.rawValue
            item.image = NSImage(systemSymbolName: mode.symbol, accessibilityDescription: nil)
            item.target = self
            menu.addItem(item)
        }
        let hint = NSMenuItem(title: "Shortcut \(settings.shortcut.display), twice to repeat", action: nil, keyEquivalent: "")
        hint.isEnabled = false
        menu.addItem(hint)
        if Feedback.screenshotCount > 0 && !Feedback.isPresented {
            let resume = NSMenuItem(title: "Open Report (\(Feedback.screenshotCount) of 5)", action: #selector(openReport), keyEquivalent: "")
            resume.target = self
            menu.addItem(resume)
        }
        menu.addItem(.separator())

        let recents = NSMenuItem(title: "Recent Reports", action: nil, keyEquivalent: "")
        let submenu = NSMenu()
        let list = settings.recents
        if list.isEmpty {
            let none = NSMenuItem(title: "No reports yet", action: nil, keyEquivalent: "")
            none.isEnabled = false
            submenu.addItem(none)
        }
        for report in list {
            let number = report.number.map { "#\($0) " } ?? ""
            let title = "\(number)\(report.product)\(report.appName.map { ", \($0)" } ?? "")  \(report.sentAt.formatted(.relative(presentation: .named)))"
            let item = NSMenuItem(title: title, action: #selector(openRecent(_:)), keyEquivalent: "")
            item.representedObject = report.url ?? report.statusUrl
            item.target = self
            item.isEnabled = (report.url ?? report.statusUrl) != nil
            submenu.addItem(item)
        }
        recents.submenu = submenu
        menu.addItem(recents)
        menu.addItem(.separator())

        account.refresh()
        let signIn: NSMenuItem
        if case .signedIn(let login) = account.state {
            signIn = NSMenuItem(title: "Signed In as \(login)", action: #selector(showSignIn), keyEquivalent: "")
        } else {
            signIn = NSMenuItem(title: "Sign In with GitHub…", action: #selector(showSignIn), keyEquivalent: "")
        }
        signIn.target = self
        menu.addItem(signIn)
        let settingsItem = NSMenuItem(title: "Settings…", action: #selector(showSettings), keyEquivalent: ",")
        settingsItem.target = self
        menu.addItem(settingsItem)
        menu.addItem(.separator())
        let quit = NSMenuItem(title: "Quit Feedback Capture", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(quit)
    }

    @objc func captureFromMenu(_ item: NSMenuItem) {
        guard let raw = item.representedObject as? String, let mode = CaptureMode(rawValue: raw) else { return }
        let app = FrontmostTracker.shared.record()
        Task { await capture(mode, app: app) }
    }

    @objc func openReport() { Feedback.presentScreenshots() }

    @objc func openRecent(_ item: NSMenuItem) {
        if let text = item.representedObject as? String, let url = URL(string: text) { NSWorkspace.shared.open(url) }
    }

    @objc func showSignIn() {
        if signInWindow == nil {
            signInWindow = makeWindow("Sign In", size: CGSize(width: 420, height: 240)) {
                SignInView(account: account) { [weak self] in self?.signInWindow?.close() }
            }
        }
        NSApp.activate()
        signInWindow?.makeKeyAndOrderFront(nil)
    }

    @objc func showSettings() {
        if settingsWindow == nil {
            let model = SettingsModel(settings: settings)
            model.apply = { [weak self] shortcut in self?.hotkey.register(shortcut) ?? false }
            model.relayChanged = { [weak self] in self?.relayChanged() }
            settingsWindow = makeWindow("Feedback Capture Settings", size: CGSize(width: 480, height: 420)) {
                SettingsView(model: model, account: account) { [weak self] in self?.showSignIn() }
            }
        }
        NSApp.activate()
        settingsWindow?.makeKeyAndOrderFront(nil)
    }

    func relayChanged() {
        tokens = KeychainTokenStore(relay: settings.relay)
        account.use(relay: settings.relay, tokens: tokens)
        configureKit()
        Feedback.options?.relay = relay
    }

    // MARK: Hotkey

    func hotkeyPressed() {
        if chooser.isOpen {
            chooser.repeatLast(settings.lastMode)
            return
        }
        guard !busy else { return }
        // Recorded before any of this app's UI appears.
        let app = FrontmostTracker.shared.record()
        Task {
            guard let mode = await chooser.run(last: settings.lastMode) else { return }
            await capture(mode, app: app)
        }
    }

    // MARK: Capture

    func capture(_ mode: CaptureMode, app: CapturedApp?) async {
        guard !busy else { return }
        busy = true
        defer { busy = false }
        settings.lastMode = mode
        if Feedback.isPresented {
            // Capturing with the sheet open is "Add another screen".
            Feedback.setAside()
            try? await Task.sleep(for: .milliseconds(300))
        }
        guard let capture = await takeCapture(mode, app: app) else { return }
        annotate(capture)
    }

    func takeCapture(_ mode: CaptureMode, app: CapturedApp?) async -> Capture? {
        var usePicker = false
        if !PermissionFlow.granted {
            var choice: PermissionFlow.Choice
            if !settings.explainedPermission {
                settings.explainedPermission = true
                choice = await permission.ask(.explain)
                if choice == .request {
                    log.info("requesting screen recording access")
                    if CGRequestScreenCaptureAccess() { choice = .request } else { choice = await permission.ask(.refused) }
                }
            } else {
                choice = await permission.ask(.refused)
            }
            switch choice {
            case .cancel: return nil
            case .systemPicker: usePicker = true
            case .request: break
            }
        }
        do throws(CaptureFailure) {
            if usePicker { return try await capturer.captureWithSystemPicker(app: app) }
            return try await capturer.capture(mode, app: app)
        } catch {
            switch error {
            case .noPermission:
                guard await permission.ask(.refused) == .systemPicker else { return nil }
                return try? await capturer.captureWithSystemPicker(app: app)
            case .cancelled:
                log.info("capture cancelled")
                return nil
            case .failed(let message):
                let alert = NSAlert()
                alert.messageText = "The capture didn't work"
                alert.informativeText = message
                NSApp.activate()
                alert.runModal()
                return nil
            }
        }
    }

    func annotate(_ capture: Capture) {
        // The app and context come from the report's first capture.
        if sender.context == nil || Feedback.screenshotCount == 0 {
            startReport(capture, others: CapturedApp.running())
        }
        Feedback.present(image: capture.image, scale: capture.scale, capturedAt: capture.capturedAt, route: capture.windowTitle, screen: capture.screen ?? NSScreen.main)
    }

    /// The send step's App and Destination for a new report. Drawing waits for neither.
    func startReport(_ capture: Capture, others: [CapturedApp], local: LocalDelivery = .system) {
        sender.context = ReportContext(screen: capture.screen, mode: capture.mode)
        Feedback.options = FeedbackReportOptions(
            relay: relay,
            detected: capture.app?.reported(windowTitle: capture.windowTitle),
            others: others.map { $0.reported() },
            local: local,
            remembered: { [settings] app in settings.rememberedDestination(for: app?.bundleId) },
            onDelivered: { [weak self] app, destination in
                self?.settings.remember(destination, for: app?.bundleId)
                self?.sender.context = nil
            }
        )
    }

    func recordSent(_ envelope: ReportEnvelope, _ receipt: ReportReceipt) {
        settings.addRecent(RecentReport(
            id: receipt.id,
            number: receipt.number,
            product: envelope.product,
            appName: envelope.context?.surface?.appName,
            url: receipt.primaryURL,
            statusUrl: receipt.statusUrl,
            sentAt: Date()
        ))
    }

    // MARK: Dock icon while the annotation window is open

    func observeWindows() {
        for name in [NSWindow.didBecomeKeyNotification, NSWindow.willCloseNotification] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] note in
                let closing = note.name == NSWindow.willCloseNotification ? note.object as? NSWindow : nil
                MainActor.assumeIsolated { self?.updateDockIcon(closing: closing) }
            }
        }
    }

    func updateDockIcon(closing: NSWindow?) {
        let open = NSApp.windows.contains { $0 !== closing && $0.isVisible && $0.identifier == Feedback.windowIdentifier }
        let policy: NSApplication.ActivationPolicy = open ? .regular : .accessory
        if NSApp.activationPolicy() != policy { NSApp.setActivationPolicy(policy) }
        if closing?.identifier == Feedback.windowIdentifier, Feedback.screenshotCount == 0 {
            sender.context = nil
            Feedback.options = nil
        }
    }
}
