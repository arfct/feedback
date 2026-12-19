#if DEBUG
import AppKit
@_spi(Debug) import FeedbackKit
import SwiftUI

/// Renders this app's windows to PNG with no person and no Screen Recording
/// permission: an app may always image its own windows. Debug builds only.
///
///     FeedbackCapture.app/Contents/MacOS/FeedbackCapture --demo <folder>
///
/// Writes menu.png, chooser.png, permission-explain.png, permission-refused.png,
/// product-picker.png, sign-in.png, settings.png, sheet.png and sheet-sent.png,
/// plus stub-send-report.json: the `report` part of the stubbed
/// `POST /v2/reports`, and frontmost.json: the app this Mac had in front at launch.
/// Nothing leaves the machine: the send goes to a stub, and the relay is set
/// to a closed loopback port. Settings live in a scratch defaults domain.
@MainActor
enum DemoHook {
    static var folder: URL? {
        let args = ProcessInfo.processInfo.arguments
        if let index = args.firstIndex(of: "--demo"), args.indices.contains(index + 1) {
            return URL(fileURLWithPath: args[index + 1], isDirectory: true)
        }
        return ProcessInfo.processInfo.environment["FEEDBACK_CAPTURE_DEMO"].map { URL(fileURLWithPath: $0, isDirectory: true) }
    }

    static let suite = "com.artifact.feedback.capture.demo"

    /// Before the controller exists: a scratch defaults domain.
    static func prepare() {
        guard folder != nil else { return }
        UserDefaults().removePersistentDomain(forName: suite)
        let defaults = UserDefaults(suiteName: suite)!
        defaults.set("http://127.0.0.1:9", forKey: "relay")
        CaptureSettings.shared = CaptureSettings(defaults: defaults)
        CaptureSettings.shared.remember(product: "demo", for: "com.example.notes")
        CaptureSettings.shared.remember(product: "engine-notes", for: "org.example.difference")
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

        // The product picker for an app the relay has no product for.
        let picker = ProductPickerModel(
            app: CapturedApp(bundleId: "org.example.orrery", name: "Orrery", version: "1.4", build: "77", processID: 0),
            products: [.init(name: "demo", repo: "arfct/demo"), .init(name: "engine-notes", repo: "arfct/engine-notes")],
            selected: "engine-notes", relay: nil, token: nil
        )
        let pickerWindow = makeWindow("Choose a Product", size: CGSize(width: 460, height: 360)) { ProductPickerView(model: picker) }
        await show(pickerWindow, name: "product-picker", folder: folder)

        // Device-flow sign-in, waiting for GitHub, with a made-up code. No request is made.
        let account = Account(relay: c.settings.relay, tokens: MemoryTokenStore())
        account.state = .waiting(FeedbackDeviceCode(deviceCode: "demo", userCode: "ADA1-8152", verificationURI: "https://github.com/login/device", interval: 5, expiresIn: 900))
        let signIn = makeWindow("Sign In", size: CGSize(width: 420, height: 240)) { SignInView(account: account) {} }
        await show(signIn, name: "sign-in", folder: folder)

        // Settings.
        c.showSettings()
        await pause(0.8)
        if let window = NSApp.windows.first(where: { $0.title == "Feedback Capture Settings" && $0.isVisible }) {
            save(windowImage([window]), to: folder.appendingPathComponent("settings.png"))
            window.close()
        }

        // The annotation sheet on a capture of another app. The picture is a
        // stand-in rendered here, because this Mac can't grant Screen Recording.
        guard let image = sampleCapture() else { log.error("demo: no sample image"); exit(1) }
        let notes = CapturedApp(bundleId: "com.example.notes", name: "Notes Example", version: "2.3.1", build: "418", processID: 0)
        c.sender.context = ReportContext(product: "demo", app: notes, windowTitle: "All notes", pageURL: nil, screen: NSScreen.main, mode: .window)
        c.configureKit(product: "demo")
        var script = FeedbackDebugScript()
        var draft = FeedbackDraft()
        draft.tap(x: 0.22, y: 0.335)
        draft.focusedText = "White text on light blue: the selected note is unreadable."
        _ = draft.collapse()
        draft.drag(from: CGPoint(x: 0.36, y: 0.2), to: CGPoint(x: 0.96, y: 0.3))
        draft.focusedText = "The title wraps under the toolbar."
        _ = draft.collapse()
        script.draft = draft
        script.message = "The sidebar selection is unreadable in dark mode."
        Feedback.nextDebugScript = script
        Feedback.present(image: image, scale: 2, route: "All notes", screen: NSScreen.main)
        await pause(1.6)
        if let sheet = sheetWindow() {
            save(windowImage([sheet]), to: folder.appendingPathComponent("sheet.png"))
        }

        // Send through Feedback.submit to the stub, then image the sent step.
        Feedback.setAside()
        await pause(0.6)
        script.autoSend = true
        script.draft = nil
        Feedback.nextDebugScript = script
        Feedback.presentScreenshots()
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
        UserDefaults().removePersistentDomain(forName: suite)
        exit(0)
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

    static func sheetWindow() -> NSWindow? {
        NSApp.windows.first { $0.identifier == Feedback.windowIdentifier && $0.isVisible }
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
        let renderer = ImageRenderer(content: NotesMock().frame(width: 1000, height: 640).environment(\.colorScheme, .dark))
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
final class RecordingTransport: FeedbackTransport, @unchecked Sendable {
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
        } else {
            status = 404
            body = #"{"error":"not_found"}"#
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: status, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": "application/json"])!
        return (Data(body.utf8), response)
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
