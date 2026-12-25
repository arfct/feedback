import AppKit
import Carbon.HIToolbox
import Revision

/// The three ways to capture.
enum CaptureMode: String, CaseIterable, Codable, Sendable {
    case window, region, screen

    var title: String {
        switch self {
        case .window: "Capture Window"
        case .region: "Capture Region"
        case .screen: "Capture Screen"
        }
    }

    var symbol: String {
        switch self {
        case .window: "macwindow"
        case .region: "rectangle.dashed"
        case .screen: "display"
        }
    }
}

/// A key and its modifiers, as Carbon's `RegisterEventHotKey` takes them.
struct Shortcut: Codable, Equatable, Sendable {
    var keyCode: UInt32
    /// Carbon modifier flags: `controlKey`, `optionKey`, `cmdKey`, `shiftKey`.
    var modifiers: UInt32

    /// Command-Shift-2, next to the system's own screenshot shortcuts.
    static let standard = Shortcut(keyCode: UInt32(kVK_ANSI_2), modifiers: UInt32(cmdKey | shiftKey))

    init(keyCode: UInt32, modifiers: UInt32) {
        self.keyCode = keyCode
        self.modifiers = modifiers
    }

    init?(event: NSEvent) {
        let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
        var carbon: UInt32 = 0
        if flags.contains(.control) { carbon |= UInt32(controlKey) }
        if flags.contains(.option) { carbon |= UInt32(optionKey) }
        if flags.contains(.command) { carbon |= UInt32(cmdKey) }
        if flags.contains(.shift) { carbon |= UInt32(shiftKey) }
        // A global shortcut needs Command, Control or Option, or it would take a plain key from every app.
        guard carbon & UInt32(controlKey | optionKey | cmdKey) != 0 else { return nil }
        self.init(keyCode: UInt32(event.keyCode), modifiers: carbon)
    }

    /// Such as ⇧⌘2.
    var display: String {
        var text = ""
        if modifiers & UInt32(controlKey) != 0 { text += "⌃" }
        if modifiers & UInt32(optionKey) != 0 { text += "⌥" }
        if modifiers & UInt32(shiftKey) != 0 { text += "⇧" }
        if modifiers & UInt32(cmdKey) != 0 { text += "⌘" }
        return text + Self.keyName(keyCode)
    }

    var menuModifiers: NSEvent.ModifierFlags {
        var flags: NSEvent.ModifierFlags = []
        if modifiers & UInt32(controlKey) != 0 { flags.insert(.control) }
        if modifiers & UInt32(optionKey) != 0 { flags.insert(.option) }
        if modifiers & UInt32(shiftKey) != 0 { flags.insert(.shift) }
        if modifiers & UInt32(cmdKey) != 0 { flags.insert(.command) }
        return flags
    }

    var menuKey: String { Self.keyName(keyCode).lowercased() }

    static func keyName(_ code: UInt32) -> String {
        let names: [Int: String] = [
            kVK_ANSI_A: "A", kVK_ANSI_B: "B", kVK_ANSI_C: "C", kVK_ANSI_D: "D", kVK_ANSI_E: "E", kVK_ANSI_F: "F",
            kVK_ANSI_G: "G", kVK_ANSI_H: "H", kVK_ANSI_I: "I", kVK_ANSI_J: "J", kVK_ANSI_K: "K", kVK_ANSI_L: "L",
            kVK_ANSI_M: "M", kVK_ANSI_N: "N", kVK_ANSI_O: "O", kVK_ANSI_P: "P", kVK_ANSI_Q: "Q", kVK_ANSI_R: "R",
            kVK_ANSI_S: "S", kVK_ANSI_T: "T", kVK_ANSI_U: "U", kVK_ANSI_V: "V", kVK_ANSI_W: "W", kVK_ANSI_X: "X",
            kVK_ANSI_Y: "Y", kVK_ANSI_Z: "Z", kVK_ANSI_0: "0", kVK_ANSI_1: "1", kVK_ANSI_2: "2", kVK_ANSI_3: "3",
            kVK_ANSI_4: "4", kVK_ANSI_5: "5", kVK_ANSI_6: "6", kVK_ANSI_7: "7", kVK_ANSI_8: "8", kVK_ANSI_9: "9",
            kVK_F1: "F1", kVK_F2: "F2", kVK_F3: "F3", kVK_F4: "F4", kVK_F5: "F5", kVK_F6: "F6",
            kVK_F7: "F7", kVK_F8: "F8", kVK_F9: "F9", kVK_F10: "F10", kVK_F11: "F11", kVK_F12: "F12",
            kVK_Space: "Space", kVK_ANSI_Minus: "-", kVK_ANSI_Equal: "=", kVK_ANSI_Slash: "/",
            kVK_ANSI_Period: ".", kVK_ANSI_Comma: ",", kVK_ANSI_Semicolon: ";", kVK_ANSI_Quote: "'",
            kVK_ANSI_LeftBracket: "[", kVK_ANSI_RightBracket: "]", kVK_ANSI_Backslash: "\\", kVK_ANSI_Grave: "`",
        ]
        return names[Int(code)] ?? "Key \(code)"
    }
}

/// A report this app sent, for the Recent Reports menu.
struct RecentReport: Codable, Equatable, Sendable {
    var id: String
    var number: Int?
    var product: String
    var appName: String?
    var url: String?
    var statusUrl: String?
    var sentAt: Date
}

/// What the app keeps between launches, in its own defaults.
@MainActor
final class CaptureSettings {
    static var shared = CaptureSettings()

    let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    private func value<T: Decodable>(_ type: T.Type, _ key: String) -> T? {
        guard let data = defaults.data(forKey: key) else { return nil }
        return try? JSONDecoder().decode(type, from: data)
    }

    private func set<T: Encodable>(_ value: T?, _ key: String) {
        if let value, let data = try? JSONEncoder().encode(value) {
            defaults.set(data, forKey: key)
        } else {
            defaults.removeObject(forKey: key)
        }
    }

    /// The relay this build names in Info.plist, else a local `npm run dev`.
    static let builtInRelay = RevisionConfig.app.relay ?? URL(string: "http://127.0.0.1:8787")!

    /// The relay. `REVISION_RELAY` overrides it in Debug builds.
    var relay: URL {
        #if DEBUG
        if let text = ProcessInfo.processInfo.environment["REVISION_RELAY"], let url = URL(string: text) { return url }
        #endif
        if let text = defaults.string(forKey: "relay"), let url = URL(string: text), url.scheme != nil { return url }
        return Self.builtInRelay
    }

    func setRelay(_ text: String) {
        let trimmed = text.trimmingCharacters(in: .whitespaces)
        if trimmed.isEmpty || URL(string: trimmed)?.scheme == nil { defaults.removeObject(forKey: "relay") }
        else { defaults.set(trimmed, forKey: "relay") }
    }

    var shortcut: Shortcut {
        get { value(Shortcut.self, "shortcut") ?? .standard }
        set { set(newValue, "shortcut") }
    }

    /// The mode the hotkey's second press repeats.
    var lastMode: CaptureMode {
        get { defaults.string(forKey: "lastMode").flatMap(CaptureMode.init) ?? .window }
        set { defaults.set(newValue.rawValue, forKey: "lastMode") }
    }

    /// Whether the window that explains Screen Recording has been shown.
    var explainedPermission: Bool {
        get { defaults.bool(forKey: "explainedPermission") }
        set { defaults.set(newValue, forKey: "explainedPermission") }
    }

    /// Products saved for each bundle id by versions before `destinationsByBundle`. Still read.
    var productsByBundle: [String: String] {
        get { value([String: String].self, "productsByBundle") ?? [:] }
        set { set(newValue, "productsByBundle") }
    }

    /// The last destination for each bundle id. `noBundle` holds the last one overall.
    var destinationsByBundle: [String: ReportDestination] {
        get { value([String: ReportDestination].self, "destinationsByBundle") ?? [:] }
        set { set(newValue, "destinationsByBundle") }
    }

    /// Every remembered destination, with the older saved products where nothing newer is.
    var rememberedDestinations: [String: ReportDestination] {
        productsByBundle.mapValues { .relay(product: $0) }.merging(destinationsByBundle) { $1 }
    }

    /// The destination last used for an app; for a capture with no app, the last one used at all.
    func rememberedDestination(for bundleId: String?) -> ReportDestination? {
        rememberedDestinations[bundleId ?? Self.noBundle]
    }

    func remember(_ destination: ReportDestination, for bundleId: String?) {
        var map = destinationsByBundle
        map[Self.noBundle] = destination
        if let bundleId { map[bundleId] = destination }
        destinationsByBundle = map
    }

    func forgetDestination(for bundleId: String) {
        destinationsByBundle[bundleId] = nil
        productsByBundle[bundleId] = nil
    }

    static let noBundle = "(none)"

    var recents: [RecentReport] {
        get { value([RecentReport].self, "recents") ?? [] }
        set { set(Array(newValue.prefix(10)), "recents") }
    }

    func addRecent(_ report: RecentReport) {
        recents = [report] + recents.filter { $0.id != report.id }
    }
}
