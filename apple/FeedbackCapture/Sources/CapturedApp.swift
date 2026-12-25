import AppKit
import Revision
import os

let log = Logger(subsystem: "com.artifact.feedback.capture", category: "capture")

/// The app a capture is of: recorded before any of this app's capture UI
/// appears, so it is the app the person was using, never this one.
struct CapturedApp: Equatable, Sendable {
    var bundleId: String?
    var name: String?
    var version: String?
    var build: String?
    var processID: pid_t
    /// Where the app's bundle is. It tells the local relay which folder a debug build came from.
    var bundlePath: String?

    /// Bundle ids of browsers: their page decides the product, and this app does
    /// not read their URL, so the send step has a field for it.
    static let browsers: Set<String> = [
        "com.apple.Safari", "com.apple.SafariTechnologyPreview", "com.google.Chrome", "com.google.Chrome.canary",
        "org.mozilla.firefox", "org.mozilla.firefoxdeveloperedition", "com.microsoft.edgemac", "com.brave.Browser",
        "company.thebrowser.Browser", "com.operasoftware.Opera", "com.vivaldi.Vivaldi", "org.chromium.Chromium",
        "app.zen-browser.zen", "com.kagi.kagimacOS",
    ]

    /// The browsers that run the Chrome extension, as the send step calls them.
    static let extensionBrowsers: [String: String] = [
        "com.google.Chrome": "Chrome", "com.google.Chrome.canary": "Chrome Canary", "com.microsoft.edgemac": "Edge",
        "com.brave.Browser": "Brave", "company.thebrowser.Browser": "Arc", "com.operasoftware.Opera": "Opera",
        "com.vivaldi.Vivaldi": "Vivaldi", "org.chromium.Chromium": "Chromium",
    ]

    var isBrowser: Bool { bundleId.map(Self.browsers.contains) ?? false }

    init(bundleId: String?, name: String?, version: String?, build: String?, processID: pid_t, bundlePath: String? = nil) {
        self.bundleId = bundleId
        self.name = name
        self.version = version
        self.build = build
        self.processID = processID
        self.bundlePath = bundlePath
    }

    /// Name, version and build read from the app bundle's `Info.plist`.
    init(_ app: NSRunningApplication) {
        let info = app.bundleURL.flatMap { Bundle(url: $0)?.infoDictionary } ?? [:]
        self.init(
            bundleId: app.bundleIdentifier,
            name: app.localizedName ?? info["CFBundleName"] as? String,
            version: info["CFBundleShortVersionString"] as? String,
            build: info["CFBundleVersion"] as? String,
            processID: app.processIdentifier,
            bundlePath: app.bundleURL?.path
        )
    }

    /// The app as the send step lists it.
    func reported(windowTitle: String? = nil) -> ReportedApp {
        ReportedApp(bundleId: bundleId, name: name, version: version, build: build, windowTitle: windowTitle, isBrowser: isBrowser, bundlePath: bundlePath)
    }

    /// The running apps with a Dock icon, by name, without this one.
    @MainActor static func running() -> [CapturedApp] {
        let own = ProcessInfo.processInfo.processIdentifier
        return NSWorkspace.shared.runningApplications
            .filter { $0.activationPolicy == .regular && $0.processIdentifier != own }
            .map { CapturedApp($0) }
            .sorted { ($0.name ?? "").localizedStandardCompare($1.name ?? "") == .orderedAscending }
    }
}

/// Keeps the last app other than this one that was frontmost, because opening
/// this app's menu can make it active.
@MainActor
final class FrontmostTracker {
    static let shared = FrontmostTracker()
    private(set) var last: NSRunningApplication?
    private var observer: NSObjectProtocol?

    func start() {
        let own = ProcessInfo.processInfo.processIdentifier
        if let front = NSWorkspace.shared.frontmostApplication, front.processIdentifier != own { last = front }
        observer = NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didActivateApplicationNotification, object: nil, queue: .main) { note in
            guard let app = note.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication,
                  app.processIdentifier != own else { return }
            MainActor.assumeIsolated { FrontmostTracker.shared.last = app }
        }
    }

    /// `NSWorkspace.shared.frontmostApplication`, or the last other app when this one is in front.
    func record() -> CapturedApp? {
        let own = ProcessInfo.processInfo.processIdentifier
        let front = NSWorkspace.shared.frontmostApplication
        let app = (front?.processIdentifier == own ? nil : front) ?? last
        guard let app else { return nil }
        let captured = CapturedApp(app)
        log.info("frontmost app \(captured.bundleId ?? "-", privacy: .public) \(captured.name ?? "-", privacy: .public) \(captured.version ?? "-", privacy: .public) (\(captured.build ?? "-", privacy: .public))")
        return captured
    }
}

/// `context.device` for this Mac.
@MainActor
enum DeviceInfo {
    static func current(screen: NSScreen?) -> ReportEnvelope.Context.Device {
        let os = ProcessInfo.processInfo.operatingSystemVersion
        let version = os.patchVersion > 0 ? "\(os.majorVersion).\(os.minorVersion).\(os.patchVersion)" : "\(os.majorVersion).\(os.minorVersion)"
        let screen = screen ?? NSScreen.main
        let dark = NSApp.effectiveAppearance.bestMatch(from: [.darkAqua, .aqua]) == .darkAqua
        return .init(
            platform: .macos,
            osVersion: version,
            model: model(),
            locale: Locale.current.identifier(.bcp47),
            timezone: TimeZone.current.identifier,
            screen: screen.map { .init(width: $0.frame.width, height: $0.frame.height, scale: $0.backingScaleFactor) },
            appearance: dark ? .dark : .light
        )
    }

    /// `hw.model`, such as `Mac16,1`.
    static func model() -> String? {
        var size = 0
        sysctlbyname("hw.model", nil, &size, nil, 0)
        guard size > 0 else { return nil }
        var bytes = [CChar](repeating: 0, count: size)
        sysctlbyname("hw.model", &bytes, &size, nil, 0)
        return String(decoding: bytes.prefix { $0 != 0 }.map { UInt8(bitPattern: $0) }, as: UTF8.self)
    }
}
