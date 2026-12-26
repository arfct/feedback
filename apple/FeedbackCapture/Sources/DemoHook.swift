#if DEBUG
import AppKit
@_spi(Debug) import Revision
import SwiftUI

/// Renders this app's windows to PNG with no person and no Screen Recording
/// permission: an app may always image its own windows. Debug builds only.
///
///     Revision.app/Contents/MacOS/Revision --demo <folder>
///
/// Writes menu.png, chooser.png, permission-explain.png, permission-refused.png,
/// sign-in.png, settings.png, sheet.png, send-step.png, app-choices.png,
/// destination-choices.png, sheet-sent.png, send-step-copy.png and sheet-copied.png,
/// plus stub-send-report.json: the `report` part of the stubbed
/// `POST /v2/reports`, and frontmost.json: the app this Mac had in front at launch.
/// The local agent's scenes write local-listening.png, local-not-listening.png,
/// send-step-local.png, send-step-also.png, sheet-sent-both.png, page-click.png,
/// page-filled.png, page-question.png, relay-stopped.png and sheet-waiting.png.
/// Nothing leaves the machine: the sends go to stubs, and the relay is set to a
/// closed loopback port. Settings live in a scratch defaults domain, and the local
/// relay's files and the outbox in a scratch folder.
@MainActor
enum DemoHook {
    static var folder: URL? {
        let args = ProcessInfo.processInfo.arguments
        if let index = args.firstIndex(of: "--demo"), args.indices.contains(index + 1) {
            return URL(fileURLWithPath: args[index + 1], isDirectory: true)
        }
        return ProcessInfo.processInfo.environment["REVISION_CAPTURE_DEMO"].map { URL(fileURLWithPath: $0, isDirectory: true) }
    }

    static let suite = "com.artifact.feedback.capture.demo"

    /// Before the controller exists: a scratch defaults domain.
    static func prepare() {
        guard folder != nil else { return }
        UserDefaults().removePersistentDomain(forName: suite)
        let defaults = UserDefaults(suiteName: suite)!
        defaults.set("http://127.0.0.1:9", forKey: "relay")
        CaptureSettings.shared = CaptureSettings(defaults: defaults)
        // As an earlier version saved them; the app still reads these.
        CaptureSettings.shared.productsByBundle = ["com.example.notes": "demo", "org.example.difference": "engine-notes"]
    }

    static func runIfAsked(_ controller: AppController) -> Bool {
        guard let folder else { return false }
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        Task { await run(controller, folder: folder) }
        return true
    }

    static func run(_ c: AppController, folder: URL) async {
        let stub = RecordingTransport()
        c.transport = stub
        // No local relay until its scenes.
        let agent = LocalStub()
        c.sender = ReportSender(local: LocalRelay(home: agent.home, transport: agent), outbox: Outbox(folder: agent.home.appendingPathComponent("outbox"))) { [unowned c] in c.relay }
        c.tokens = MemoryTokenStore(token: "gho_demo_token", login: "ada-lovelace")
        c.account.use(relay: c.settings.relay, tokens: c.tokens)
        c.start()
        // An opaque backdrop behind glass, so translucent panels image cleanly.
        let backdrop = Backdrop()

        // The frontmost app as the hotkey would record it.
        let front = FrontmostTracker.shared.record()
        write(json: [
            "bundleId": front?.bundleId ?? NSNull(), "name": front?.name ?? NSNull(),
            "version": front?.version ?? NSNull(), "build": front?.build ?? NSNull(),
        ], to: folder.appendingPathComponent("frontmost.json"))

        // The status item's menu, imaged from a timer while it tracks.
        if let button = c.statusItem?.button, let menu = c.statusItem?.menu {
            c.buildMenu(menu)
            let timer = Timer(timeInterval: 0.8, repeats: false) { _ in
                MainActor.assumeIsolated {
                    save(menuWindowImage(), backdrop: nil, to: folder.appendingPathComponent("menu.png"))
                    (NSApp.delegate as? AppController)?.statusItem?.menu?.cancelTracking()
                }
            }
            RunLoop.main.add(timer, forMode: .common)
            button.performClick(nil)
        } else {
            log.error("demo: no status item")
        }
        await pause(0.4)

        // The hotkey's chooser.
        let center = NSScreen.main.map { CGPoint(x: $0.frame.midX, y: $0.frame.midY + 120) } ?? .zero
        let chooser = Task { await c.chooser.run(last: .window, at: center) }
        await pause(0.8)
        if let panel = NSApp.windows.first(where: { $0 is ChooserPanel && $0.isVisible }) {
            backdrop.show(below: panel)
            save(windowImage([panel, backdrop.window]), crop: panel, to: folder.appendingPathComponent("chooser.png"))
            backdrop.hide()
        }
        c.chooser.repeatLast(.window)
        _ = await chooser.value

        // The permission windows.
        for (stage, name) in [(PermissionFlow.Stage.explain, "permission-explain"), (.refused, "permission-refused")] {
            let flow = PermissionFlow()
            let ask = Task { await flow.ask(stage) }
            await pause(0.8)
            if let window = NSApp.windows.first(where: { $0.identifier?.rawValue == "permission" && $0.isVisible }) {
                save(windowImage([window]), to: folder.appendingPathComponent("\(name).png"))
                window.close()
            }
            _ = await ask.value
        }

        // Device-flow sign-in, waiting for GitHub, with a made-up code. No request is made.
        let account = Account(relay: c.settings.relay, tokens: MemoryTokenStore())
        account.state = .waiting(RevisionDeviceCode(deviceCode: "demo", userCode: "ADA1-8152", verificationURI: "https://github.com/login/device", interval: 5, expiresIn: 900))
        let signIn = makeWindow("Sign In", size: CGSize(width: 420, height: 240)) { SignInView(account: account) {} }
        await show(signIn, name: "sign-in", folder: folder)

        // Settings.
        c.showSettings()
        await pause(0.8)
        if let window = NSApp.windows.first(where: { $0.title == "Revision Settings" && $0.isVisible }) {
            save(windowImage([window]), to: folder.appendingPathComponent("settings.png"))
            window.close()
        }

        // The annotation sheet on a capture of another app. The picture is a
        // stand-in rendered here, because this Mac can't grant Screen Recording.
        guard let image = sampleCapture() else { log.error("demo: no sample image"); exit(1) }
        let notes = CapturedApp(bundleId: "com.example.notes", name: "Notes Example", version: "2.3.1", build: "418", processID: 0)
        let others = [
            CapturedApp(bundleId: "org.example.difference", name: "Difference Engine", version: "2.0", build: "31", processID: 0),
            CapturedApp(bundleId: "org.example.orrery", name: "Orrery", version: "1.4", build: "77", processID: 0),
        ]
        let capture = Capture(image: image, scale: 2, screen: NSScreen.main, app: notes, windowTitle: "All notes", mode: .window)
        // Copying is recorded here and never reaches the pasteboard.
        var copied = 0
        let local = LocalDelivery(copy: { copied += $0.count; return true }, save: { _, _ in nil })
        c.startReport(capture, others: others, local: local)
        var script = RevisionDebugScript()
        var draft = RevisionDraft()
        draft.tap(x: 0.22, y: 0.335)
        draft.focusedText = "White text on light blue: the selected note is unreadable."
        _ = draft.collapse()
        draft.drag(from: CGPoint(x: 0.36, y: 0.2), to: CGPoint(x: 0.96, y: 0.3))
        draft.focusedText = "The title wraps under the toolbar."
        _ = draft.collapse()
        script.draft = draft
        script.message = "The sidebar selection is unreadable in dark mode."
        Revision.nextDebugScript = script
        Revision.present(image: image, scale: 2, route: "All notes", screen: NSScreen.main)
        await pause(1.6)
        if let sheet = sheetWindow() {
            save(windowImage([sheet]), to: folder.appendingPathComponent("sheet.png"))
        }

        // The send step with both rows, then each row's menu open.
        Revision.setAside()
        await pause(0.6)
        script.step = .confirm
        script.draft = nil
        Revision.nextDebugScript = script
        Revision.presentScreenshots()
        await pause(1.6)
        if let sheet = sheetWindow() {
            save(windowImage([sheet]), to: folder.appendingPathComponent("send-step.png"))
            // High on the screen, so the menus open whole instead of scrolling.
            if let screen = sheet.screen { sheet.setFrameOrigin(NSPoint(x: sheet.frame.minX, y: screen.visibleFrame.maxY - sheet.frame.height)) }
            await pause(0.3)
            let rows = menuRows(in: sheet)
            if rows.count >= 2 {
                await imageMenu(at: rows[0], in: sheet, to: folder.appendingPathComponent("app-choices.png"))
                await pause(0.6)
                await imageMenu(at: rows[1], in: sheet, to: folder.appendingPathComponent("destination-choices.png"))
                await pause(0.6)
            } else {
                log.error("demo: \(rows.count, privacy: .public) menus in the send step")
            }
        }

        // Send through Revision.submit to the stub, then image the sent step.
        Revision.setAside()
        await pause(0.6)
        script.autoSend = true
        Revision.nextDebugScript = script
        Revision.presentScreenshots()
        for _ in 0..<60 where !stub.requests.contains(where: { $0.url?.path == "/v2/reports" }) { await pause(0.25) }
        await pause(1.5)
        if let sheet = sheetWindow() {
            save(windowImage([sheet]), to: folder.appendingPathComponent("sheet-sent.png"))
        }
        if let request = stub.requests.first(where: { $0.url?.path == "/v2/reports" }), let body = request.httpBody,
           let type = request.value(forHTTPHeaderField: "Content-Type"), let boundary = type.components(separatedBy: "boundary=").last {
            let parts = MultipartForm.decode(body, boundary: boundary)
            if let report = parts.first(where: { $0.name == "report" }),
               let object = try? JSONSerialization.jsonObject(with: report.data),
               let pretty = try? JSONSerialization.data(withJSONObject: object, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]) {
                try? pretty.write(to: folder.appendingPathComponent("stub-send-report.json"))
            }
            let summary = parts.map { "\($0.name) \($0.contentType ?? "-") \($0.filename ?? "-") \($0.data.count) bytes" }.joined(separator: "\n")
            let head = "POST \(request.url?.absoluteString ?? "")\nAuthorization: \(request.value(forHTTPHeaderField: "Authorization") == nil ? "none" : "token (redacted)")\nContent-Type: multipart/form-data\n\n"
            try? (head + summary + "\n").write(to: folder.appendingPathComponent("stub-send-parts.txt"), atomically: true, encoding: .utf8)
            log.info("demo: stub send recorded")
        } else {
            log.error("demo: no /v2/reports request was recorded")
        }

        // Signed out, with nothing written: the send step for Copy image, then its finished step.
        sheetWindow()?.close()
        await pause(0.6)
        let sent = stub.requests.count
        c.tokens = MemoryTokenStore()
        c.configureKit()
        c.startReport(capture, others: others, local: local)
        Revision.options?.choose(destination: .copyImage)
        var copy = RevisionDebugScript()
        copy.autoSend = true
        Revision.nextDebugScript = copy
        Revision.present(image: image, scale: 2, route: "All notes", screen: NSScreen.main)
        await pause(2.4)
        if let sheet = sheetWindow() { save(windowImage([sheet]), to: folder.appendingPathComponent("send-step-copy.png")) }
        for _ in 0..<40 where copied == 0 { await pause(0.25) }
        await pause(1)
        if let sheet = sheetWindow() { save(windowImage([sheet]), to: folder.appendingPathComponent("sheet-copied.png")) }
        log.info("demo: copied \(copied, privacy: .public) image(s) with \(stub.requests.count - sent, privacy: .public) relay requests")
        let copiedOnly = copied == 1 && stub.requests.count == sent
        sheetWindow()?.close()
        await localScenes(c, agent: agent, others: others, local: local, folder: folder)
        try? FileManager.default.removeItem(at: agent.home)
        UserDefaults().removePersistentDomain(forName: suite)
        exit(copiedOnly ? 0 : 1)
    }

    // MARK: The local agent

    static func localScenes(_ c: AppController, agent: LocalStub, others: [CapturedApp], local: LocalDelivery, folder: URL) async {
        c.tokens = MemoryTokenStore(token: "gho_demo_token", login: "ada-lovelace")
        c.configureKit()
        let app = CapturedApp(bundleId: "com.example.menagerie", name: "Menagerie", version: "1.2", build: "9", processID: 0, bundlePath: "/Users/ada/Code/menagerie/build/Menagerie.app")
        let chrome = CapturedApp(bundleId: "com.google.Chrome", name: "Google Chrome", version: "142.0", build: "1", processID: 0)
        guard let image = render(AnimalMock()) else { return }

        /// Opens the send step on a new report.
        func open(_ app: CapturedApp, title: String, send: Bool = false, then setUp: () async -> Void = {}) async -> NSWindow? {
            sheetWindow()?.close()
            await pause(0.8)
            let capture = Capture(image: image, scale: 2, screen: NSScreen.main, app: app, windowTitle: title, mode: .window)
            c.startReport(capture, others: others, local: local)
            c.askForPage(capture)
            var script = RevisionDebugScript()
            script.message = "The Save button stays disabled after I fix the name."
            script.step = .confirm
            script.autoSend = send
            Revision.nextDebugScript = script
            Revision.present(image: image, scale: 2, route: title, screen: NSScreen.main)
            await pause(1.2)
            // Closing the last report hid the app, so its window may have opened inactive.
            NSApp.activate(ignoringOtherApps: true)
            if let window = sheetWindow() {
                window.makeKeyAndOrderFront(nil)
                // The same size on every display, tall enough for every row.
                window.setFrame(NSRect(x: 40, y: 40, width: 948, height: 760), display: true)
            }
            await setUp()
            await pause(send ? 4 : 1)
            // On a small display the rows are below the fold.
            if let scroll = sheetWindow()?.contentView.flatMap(formScroll), let form = scroll.documentView {
                form.scroll(NSPoint(x: 0, y: form.isFlipped ? form.bounds.height : 0))
                await pause(0.5)
            }
            return sheetWindow()
        }
        /// The person clicks the extension; its answer is on screen when this returns.
        func click() async {
            for _ in 0..<100 where Revision.options?.pageHint == nil { await pause(0.1) }
            agent.click()
            for _ in 0..<100 where Revision.options?.page == nil && Revision.options?.pageQuestion == nil { await pause(0.1) }
        }
        func shoot(_ window: NSWindow?, _ name: String) {
            if let window { save(windowImage([window]), to: folder.appendingPathComponent("\(name).png")) } else { log.error("demo: no window for \(name, privacy: .public)") }
        }
        func shootMenu(_ window: NSWindow?, _ name: String) async {
            guard let window, let screen = window.screen else { return }
            window.setFrameOrigin(NSPoint(x: window.frame.minX, y: screen.visibleFrame.maxY - window.frame.height))
            await pause(0.3)
            let rows = menuRows(in: window)
            guard rows.count >= 2 else { return log.error("demo: \(rows.count, privacy: .public) menus for \(name, privacy: .public)") }
            await imageMenu(at: rows[1], in: window, to: folder.appendingPathComponent("\(name).png"))
            await pause(0.6)
        }

        agent.run(listening: 1)
        var window = await open(app, title: "New animal")
        shoot(window, "send-step-local")
        await shootMenu(window, "local-listening")
        window = await open(app, title: "New animal") {
            Revision.options?.choose(destination: .agent(project: "menagerie", root: LocalStub.root, also: .init(product: "demo")))
        }
        shoot(window, "send-step-also")
        shoot(await open(app, title: "New animal", send: true) {
            Revision.options?.choose(destination: .agent(project: "menagerie", root: LocalStub.root, also: .init(product: "demo")))
        }, "sheet-sent-both")
        c.settings.forgetDestination(for: "com.example.menagerie")
        agent.run(listening: 0)
        await shootMenu(await open(app, title: "New animal"), "local-not-listening")

        // A browser window: the click is asked for, then its answer fits the window, then it doesn't.
        agent.run(listening: 1)
        shoot(await open(chrome, title: "New animal - Menagerie"), "page-click")
        shoot(await open(chrome, title: "New animal - Menagerie") { await click() }, "page-filled")
        shoot(await open(chrome, title: "Orrery - Planets") { await click() }, "page-question")

        // The relay stops while its project is remembered: the report is kept.
        agent.stop()
        c.settings.remember(.agent(project: "menagerie", root: LocalStub.root), for: "com.example.menagerie")
        shoot(await open(app, title: "New animal"), "relay-stopped")
        shoot(await open(app, title: "New animal", send: true), "sheet-waiting")
        sheetWindow()?.close()
        if c.sender.outbox.entries.count != 1 { log.error("demo: \(c.sender.outbox.entries.count, privacy: .public) reports waiting, not 1") }
    }

    static func formScroll(_ view: NSView) -> NSScrollView? {
        (view as? NSScrollView) ?? view.subviews.lazy.compactMap(formScroll).first
    }

    // MARK: Helpers

    static func pause(_ seconds: Double) async {
        try? await Task.sleep(for: .seconds(seconds))
    }

    static func show(_ window: NSWindow, name: String, folder: URL) async {
        NSApp.activate()
        window.makeKeyAndOrderFront(nil)
        await pause(0.8)
        save(windowImage([window]), to: folder.appendingPathComponent("\(name).png"))
        window.close()
    }

    /// The centers of the send step's menus, top first. SwiftUI draws them without an
    /// NSPopUpButton, so they are found by the key views it adds inside the form.
    static func menuRows(in window: NSWindow) -> [NSPoint] {
        func keyViews(_ view: NSView, inForm: Bool) -> [NSView] {
            let inForm = inForm || view is NSScrollView
            let own = inForm && String(describing: type(of: view)).contains("KeyViewProxy") ? [view] : []
            return own + view.subviews.flatMap { keyViews($0, inForm: inForm) }
        }
        guard let content = window.contentView else { return [] }
        return keyViews(content, inForm: false)
            .map { $0.convert($0.bounds, to: nil) }
            .sorted { $0.midY > $1.midY }
            .map { NSPoint(x: $0.midX, y: $0.midY) }
    }

    /// Clicks a menu inside this app's own window, images it while it tracks, and closes it.
    static func imageMenu(at point: NSPoint, in window: NSWindow, to url: URL) async {
        @MainActor final class Open { var menu: NSMenu? }
        let open = Open()
        let observer = NotificationCenter.default.addObserver(forName: NSMenu.didBeginTrackingNotification, object: nil, queue: nil) { note in
            nonisolated(unsafe) let menu = note.object as? NSMenu
            MainActor.assumeIsolated { if open.menu == nil { open.menu = menu } }
        }
        let timer = Timer(timeInterval: 0.8, repeats: false) { _ in
            MainActor.assumeIsolated {
                if open.menu == nil {
                    log.error("demo: no menu opened for \(url.lastPathComponent, privacy: .public)")
                } else {
                    save(menuWindowImage(), to: url)
                }
                open.menu?.cancelTracking()
            }
        }
        RunLoop.main.add(timer, forMode: .common)
        func event(_ type: NSEvent.EventType) -> NSEvent? {
            NSEvent.mouseEvent(with: type, location: point, modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
        }
        // SwiftUI may open the menu now or on a later turn of the run loop.
        if let up = event(.leftMouseUp) { NSApp.postEvent(up, atStart: false) }
        if let down = event(.leftMouseDown) { NSApp.postEvent(down, atStart: true) }
        await pause(1.4)
        NotificationCenter.default.removeObserver(observer)
    }

    static func sheetWindow() -> NSWindow? {
        NSApp.windows.first { $0.identifier == Revision.windowIdentifier && $0.isVisible }
    }

    static func write(json: [String: Any], to url: URL) {
        if let data = try? JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys]) { try? data.write(to: url) }
    }

    typealias ListImage = @convention(c) (CGRect, UInt32, UInt32, UInt32) -> Unmanaged<CGImage>?
    typealias ArrayImage = @convention(c) (CGRect, CFArray, UInt32) -> Unmanaged<CGImage>?

    static let coreGraphics = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", RTLD_NOW)

    /// `CGWindowListCreateImageFromArray`, which the SDK marks unavailable, resolved at run time.
    static func windowImage(_ windows: [NSWindow]) -> CGImage? {
        windowImage(ids: windows.map { CGWindowID(truncatingIfNeeded: $0.windowNumber) })
    }

    static func windowImage(ids: [CGWindowID]) -> CGImage? {
        guard let symbol = dlsym(coreGraphics, "CGWindowListCreateImageFromArray") else { return nil }
        var pointers: [UnsafeRawPointer?] = ids.map { UnsafeRawPointer(bitPattern: UInt($0)) }
        guard let array = CFArrayCreate(nil, &pointers, pointers.count, nil) else { return nil }
        // 1 | 8: bounds ignore framing, best resolution.
        return unsafeBitCast(symbol, to: ArrayImage.self)(.null, array, 1 | 8)?.takeRetainedValue()
    }

    /// The menu this app is tracking: its highest window of its own.
    static func menuWindowImage() -> CGImage? {
        let own = ProcessInfo.processInfo.processIdentifier
        let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
        let menus = list.filter {
            ($0[kCGWindowOwnerPID as String] as? Int32) == own && ($0[kCGWindowLayer as String] as? Int ?? 0) >= Int(CGWindowLevelForKey(.popUpMenuWindow)) - 1
        }
        let menu = menus.max { area($0) < area($1) }
        guard let id = menu?[kCGWindowNumber as String] as? CGWindowID else { log.error("demo: no menu window"); return nil }
        return windowImage(ids: [id])
    }

    static func area(_ info: [String: Any]) -> CGFloat {
        guard let bounds = info[kCGWindowBounds as String] as? NSDictionary, let rect = CGRect(dictionaryRepresentation: bounds) else { return 0 }
        return rect.width * rect.height
    }

    static func save(_ image: CGImage?, backdrop: NSWindow? = nil, crop: NSWindow? = nil, to url: URL) {
        guard var image else { log.error("demo: \(url.lastPathComponent, privacy: .public) not captured"); return }
        if let crop, let screen = crop.screen {
            // The array image spans the backdrop's screen; cut out the panel, with a margin for its shadow.
            let scale = CGFloat(image.width) / screen.frame.width
            let frame = crop.frame.insetBy(dx: -24, dy: -24)
            let rect = CGRect(x: (frame.minX - screen.frame.minX) * scale, y: (screen.frame.maxY - frame.maxY) * scale, width: frame.width * scale, height: frame.height * scale)
            if let cropped = image.cropping(to: rect.integral) { image = cropped }
        }
        let rep = NSBitmapImageRep(cgImage: image)
        guard let data = rep.representation(using: .png, properties: [:]) else { return }
        try? data.write(to: url)
        log.info("demo: wrote \(url.lastPathComponent, privacy: .public) \(image.width, privacy: .public)x\(image.height, privacy: .public)")
    }

    /// A stand-in for another app's window: a notes app with a dark sidebar.
    static func sampleCapture() -> CGImage? {
        render(NotesMock().environment(\.colorScheme, .dark))
    }

    static func render(_ view: some View) -> CGImage? {
        let renderer = ImageRenderer(content: view.frame(width: 1000, height: 640))
        renderer.scale = 2
        return renderer.cgImage
    }
}

/// A full-screen gradient one level below a translucent panel.
@MainActor
final class Backdrop {
    let window: NSWindow

    init() {
        let frame = NSScreen.main?.frame ?? CGRect(x: 0, y: 0, width: 1440, height: 900)
        window = NSWindow(contentRect: frame, styleMask: [.borderless], backing: .buffered, defer: false)
        window.isReleasedWhenClosed = false
        window.contentView = NSHostingView(rootView: LinearGradient(colors: [Color(red: 0.36, green: 0.42, blue: 0.62), Color(red: 0.72, green: 0.56, blue: 0.62)], startPoint: .topLeading, endPoint: .bottomTrailing))
    }

    func show(below panel: NSWindow) {
        window.level = NSWindow.Level(rawValue: panel.level.rawValue - 1)
        window.orderFrontRegardless()
        RunLoop.main.run(until: Date().addingTimeInterval(0.3))
    }

    func hide() { window.orderOut(nil) }
}

/// Records requests and answers `POST /v2/reports` with a receipt, as the relay would.
final class RecordingTransport: RevisionTransport, @unchecked Sendable {
    private let lock = NSLock()
    private var recorded: [URLRequest] = []
    var requests: [URLRequest] { lock.withLock { recorded } }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        lock.withLock { recorded.append(request) }
        let path = request.url?.path ?? ""
        let body: String
        let status: Int
        if path == "/v2/reports" {
            status = 201
            body = #"{"id":"0b9d4c1e-72aa-4f0e-8d3b-5a6c7e8f9012","number":42,"status":"new","statusUrl":"http://127.0.0.1:9/r/0b9d4c1e#st_demo","deliveries":[{"adapter":"github","state":"delivered","url":"https://github.com/arfct/demo/issues/42"}],"replayed":false}"#
        } else if path == "/v2/products" {
            status = 200
            body = #"{"products":[{"product":"demo","repo":"arfct/demo","canPush":true,"destinations":["github","slack"]},{"product":"engine-notes","repo":"arfct/engine-notes","canPush":false,"destinations":["github"]}]}"#
        } else {
            status = 404
            body = #"{"error":"not_found"}"#
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
        return (Data(body.utf8), response)
    }
}

/// A local relay with a made-up token: its files are in a scratch folder and its answers come from here.
final class LocalStub: RevisionTransport, @unchecked Sendable {
    static let root = "/Users/ada/Code/menagerie"
    static let token = "rvl_c_abcd2345_EXAMPLEEXAMPLEEXAMPLEEXAMPLE0000"
    let home = FileManager.default.temporaryDirectory.appendingPathComponent("revision-demo-\(UUID().uuidString)", isDirectory: true)
    private let lock = NSLock()
    private var listening = 0
    private var clicked = false

    func run(listening: Int) {
        lock.withLock { self.listening = listening }
        try? FileManager.default.createDirectory(at: home, withIntermediateDirectories: true)
        try? Self.token.write(to: home.appendingPathComponent("token"), atomically: true, encoding: .utf8)
        try? #"{"url":"http://127.0.0.1:7384","pid":\#(ProcessInfo.processInfo.processIdentifier)}"#.write(to: home.appendingPathComponent("relay.json"), atomically: true, encoding: .utf8)
    }

    func stop() { try? FileManager.default.removeItem(at: home.appendingPathComponent("relay.json")) }

    /// The person clicks the extension.
    func click() { lock.withLock { clicked = true } }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        guard let url = request.url else { throw URLError(.badURL) }
        let path = url.path
        if path.hasSuffix("/wait") { try await Task.sleep(for: .seconds(2)) }
        let (listening, clicked) = lock.withLock { (self.listening, self.clicked) }
        let project = #""root":"\#(Self.root)","repo":"arfct/demo","listening":\#(listening)"#
        let body: String
        switch path {
        case "/.well-known/revision-local":
            let nonce = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "nonce" }?.value ?? ""
            let proof = LocalRelayProof.make(token: Self.token, instance: "demo", port: 7384, nonce: nonce)
            body = #"{"protocol":"revision.local/1","instance":"demo","capabilities":["reports","agents","detect","handoff"],"proof":"\#(proof)"}"#
        case "/local/v1/projects":
            body = #"{"projects":[{"id":"menagerie","product":"demo",\#(project)},{"id":"orrery","root":"/Users/ada/Code/orrery","listening":0}]}"#
        case "/v2/products/resolve":
            let signal = url.query()?.contains("origin=") == true ? "port" : "build-path"
            body = #"{"products":[{"product":"menagerie",\#(project),"evidence":[{"signal":"\#(signal)"}]}]}"#
        case "/v2/reports":
            body = #"{"id":"demo","number":12,"deliveries":[{"adapter":"agent","state":"pending"}]}"#
        case "/local/v1/handoffs":
            lock.withLock { self.clicked = false }
            body = #"{"id":"h1"}"#
        case "/local/v1/handoffs/h1" where clicked:
            body = #"{"handoff":{"id":"h1","state":"answered","answer":{"context":{"surface":{"kind":"web","origin":"http://localhost:5173"},"page":{"url":"http://localhost:5173/animals/new","title":"New animal"}}}}}"#
        default: body = #"{"handoffs":[]}"#
        }
        return (Data(body.utf8), HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: nil)!)
    }
}

/// A stand-in for a web page: a form with a disabled button.
struct AnimalMock: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text("New animal").font(.system(size: 30, weight: .bold))
            ForEach(["Name", "Species", "Enclosure"], id: \.self) { label in
                VStack(alignment: .leading, spacing: 6) {
                    Text(label).font(.system(size: 14, weight: .semibold))
                    RoundedRectangle(cornerRadius: 6).strokeBorder(Color(white: 0.75)).frame(width: 420, height: 34)
                }
            }
            Text("Save").foregroundStyle(.white).padding(.horizontal, 22).padding(.vertical, 9).background(Color(white: 0.75), in: .rect(cornerRadius: 6))
            Spacer()
        }
        .foregroundStyle(.black)
        .padding(48)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(.white)
    }
}

struct NotesMock: View {
    let notes = [
        ("Bernoulli numbers", "Note G: the method for computing them"),
        ("The Analytical Engine", "Operations, variables and cards"),
        ("Difference Engine No. 2", "Parts list for the printing apparatus"),
        ("Jacquard loom", "Punched cards as instructions"),
        ("Letter to Babbage", "On the translation of Menabrea"),
    ]

    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 4) {
                Text("All notes").font(.system(size: 13, weight: .semibold)).foregroundStyle(.secondary).padding(.bottom, 8)
                ForEach(Array(notes.enumerated()), id: \.offset) { index, note in
                    VStack(alignment: .leading, spacing: 2) {
                        Text(note.0).font(.system(size: 14, weight: .semibold))
                        Text(note.1).font(.system(size: 12)).opacity(0.8)
                    }
                    .foregroundStyle(index == 1 ? Color.white : Color.primary)
                    .padding(10)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(index == 1 ? Color(red: 0.72, green: 0.84, blue: 1.0) : .clear, in: .rect(cornerRadius: 8))
                }
                Spacer()
            }
            .padding(.top, 52)
            .padding(.horizontal, 12)
            .frame(width: 300)
            .background(Color(white: 0.16))
            VStack(alignment: .leading, spacing: 14) {
                Text("The Analytical Engine: operations, variables and the cards that carry them between the mill and the store")
                    .font(.system(size: 24, weight: .bold))
                Text("The engine has two parts: the store, where numbers are kept, and the mill, where operations are performed on them. Operation cards say what to do; variable cards say which columns of the store to use.")
                    .font(.system(size: 15)).foregroundStyle(.secondary)
                Spacer()
            }
            .padding(.top, 56)
            .padding(.horizontal, 32)
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
            .background(Color(white: 0.11))
        }
        .overlay(alignment: .topLeading) {
            HStack(spacing: 8) {
                Circle().fill(Color.red).frame(width: 12)
                Circle().fill(Color.yellow).frame(width: 12)
                Circle().fill(Color.green).frame(width: 12)
            }
            .padding(18)
        }
        .clipShape(.rect(cornerRadius: 16))
    }
}
#endif
