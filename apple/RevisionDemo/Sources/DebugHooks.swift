#if DEBUG
@_spi(Debug) import Revision
import Foundation
import SwiftUI

/// Launch-time hooks for scripts and screenshots, read from the environment
/// (`SIMCTL_CHILD_<NAME>=… xcrun simctl launch …`). Debug builds only.
///
/// - REVISION_RELAY: the relay's base URL, e.g. http://127.0.0.1:5184 for `npm run review:local`.
/// - REVISION_TAB: today, trips or settings.
/// - REVISION_OPEN=1: opens the sheet once the app is on screen.
/// - REVISION_SIMULATE_SCREENSHOT=1: posts the screenshot notification instead (the default trigger).
/// - REVISION_SAMPLE: preloads comments and drawings. `pins` (a point and an area, the
///   area's bubble open with the keyboard up), `pins-collapsed`, `markup` (a box, a pen
///   stroke and a redaction), `all`, or `multi` (with REVISION_SCREENS: a pin on the
///   first screenshot, a pin and a box on the third, the first selected).
/// - REVISION_SAMPLE=spoken: a circle, an underline and words said with each, on the Today tab.
/// - REVISION_ANY_TOUCH=1: a finger starts feedback by drawing, as Apple Pencil does.
/// - REVISION_MODE: pins or markup, overriding the relay's settings.
/// - REVISION_STEP=confirm: opens on the confirmation step.
/// - REVISION_MESSAGE: the whole-screen message.
/// - REVISION_SAMPLE_SIGNIN=1: the device-code sign-in state with a made-up code (no request).
/// - REVISION_AUTOSEND=1: goes to the confirmation step and sends.
/// - REVISION_DARK=1: dark mode.
/// - REVISION_ACCENT=<rrggbb>,<rrggbb>: the theme's accent and on-accent colours.
/// - REVISION_SHAKE=1: runs the shake trigger, which shows the floating button.
/// - REVISION_BUTTON=menu: shows the floating button with its menu open.
/// - REVISION_SETTINGS=1: opens Feedback settings.
/// - REVISION_CAPTURE=<seconds>: calls Revision.captureScreen after that long and
///   writes it to the app's Caches as capture.png.
///
/// - REVISION_SCREENS=today,trips,settings: shows each tab in turn and adds it to
///   Revision.screenshots, as a shake or "Add this screen" does.
/// - REVISION_AFTER=menu|sheet: once those screens are added, opens the button's
///   menu, or the sheet on the screenshots (Send feedback). Without it the
///   button shows with its count, its menu closed after the entrance.
///
/// - REVISION_PLACE=<left|right>:<fraction>: puts the floating button against that edge,
///   that far down, as a drag dropped there would, 5 s after launch (once the entrance has settled).
/// - REVISION_FLING=<dx>,<dy>@<seconds>: after that long, releases the button with that
///   velocity (pt/s) as a throw would: off the screen and hidden if it's a throw past an edge.
///
/// Every capture added to Revision.screenshots is written to the app's Caches as shake.png,
/// and as shake-<n>.png, numbered from 1 in the order they were added.
@MainActor
enum DebugHooks {
    static let env = ProcessInfo.processInfo.environment

    static var relay: URL? {
        env["REVISION_RELAY"].flatMap(URL.init(string:))
    }

    static func flag(_ name: String) -> Bool {
        ["1", "true", "yes"].contains(env[name]?.lowercased() ?? "")
    }

    static func run(tab: Binding<DemoTab>) {
        if let name = env["REVISION_TAB"], let value = DemoTab(rawValue: name) {
            tab.wrappedValue = value
        }
        if let pair = env["REVISION_ACCENT"]?.split(separator: ",").compactMap({ UInt32($0, radix: 16) }), pair.count == 2 {
            func colour(_ hex: UInt32) -> Color {
                Color(.sRGB, red: Double(hex >> 16 & 0xff) / 255, green: Double(hex >> 8 & 0xff) / 255, blue: Double(hex & 0xff) / 255)
            }
            Revision.theme = RevisionTheme(accent: colour(pair[0]), onAccent: colour(pair[1]))
        }
        if flag("REVISION_DARK") {
            for scene in UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }) {
                scene.windows.forEach { $0.overrideUserInterfaceStyle = .dark }
            }
        }
        var captures = 0
        Revision.onShakeScreenshot = {
            captures += 1
            save("shake.png", $0.image)
            save("shake-\(captures).png", $0.image)
        }
        if let place = env["REVISION_PLACE"] {
            let parts = place.split(separator: ":")
            // After the button is shown and its entrance has settled, which place it themselves.
            Task {
                try? await Task.sleep(for: .seconds(5))
                Revision.placeButton(side: String(parts.first ?? "right"), fraction: parts.count > 1 ? Double(parts[1]) ?? 0.5 : 0.5)
            }
        }
        if let fling = env["REVISION_FLING"] {
            let parts = fling.split(separator: "@")
            let velocity = parts[0].split(separator: ",").compactMap { Double($0) }
            let delay = parts.count > 1 ? Double(parts[1]) ?? 4 : 4
            if velocity.count == 2 {
                Task {
                    try? await Task.sleep(for: .seconds(delay))
                    demoLog.info("hooks fling \(velocity[0], privacy: .public),\(velocity[1], privacy: .public)")
                    Revision.flingButton(dx: velocity[0], dy: velocity[1])
                }
            }
        }
        if let seconds = env["REVISION_CAPTURE"].flatMap(Double.init) {
            Task {
                try? await Task.sleep(for: .seconds(seconds))
                if let image = Revision.captureScreen() { save("capture.png", image) }
            }
        }
        if let list = env["REVISION_SCREENS"] {
            let tabs = list.split(separator: ",").compactMap { DemoTab(rawValue: $0.trimmingCharacters(in: .whitespaces)) }
            let after = env["REVISION_AFTER"]
            demoLog.info("hooks screens=\(tabs.map(\.rawValue).joined(separator: ","), privacy: .public) after=\(after ?? "-", privacy: .public)")
            Task {
                try? await Task.sleep(for: .seconds(1.2))
                Revision.clearScreenshots()
                for value in tabs {
                    tab.wrappedValue = value
                    try? await Task.sleep(for: .seconds(0.9))
                    Revision.addThisScreen()
                }
                try? await Task.sleep(for: .seconds(0.6))
                switch after {
                case "menu": Revision.openButtonMenu()
                case "sheet":
                    Revision.nextDebugScript = script()
                    Revision.presentScreenshots()
                default:
                    // The entrance ends with the menu open; close it to show the count.
                    Revision.showButton()
                    try? await Task.sleep(for: .seconds(4))
                    Revision.closeButtonMenu()
                }
            }
        }
        let shake = flag("REVISION_SHAKE"), menu = env["REVISION_BUTTON"] == "menu", settings = flag("REVISION_SETTINGS")
        if shake || menu || settings {
            demoLog.info("hooks shake=\(shake, privacy: .public) button=\(env["REVISION_BUTTON"] ?? "-", privacy: .public) settings=\(settings, privacy: .public)")
            Task {
                try? await Task.sleep(for: .seconds(1.2))
                if shake { Revision.simulateShake() }
                if menu { Revision.openButtonMenu() }
                if settings { Revision.presentSettings() }
            }
        }
        let open = flag("REVISION_OPEN"), simulate = flag("REVISION_SIMULATE_SCREENSHOT")
        guard open || simulate else { return }
        Revision.nextDebugScript = script()
        demoLog.info("hooks open=\(open, privacy: .public) simulateScreenshot=\(simulate, privacy: .public) sample=\(env["REVISION_SAMPLE"] ?? "-", privacy: .public)")
        Task {
            // Let the first screen settle so the capture shows it.
            try? await Task.sleep(for: .seconds(1.2))
            if simulate { Revision.simulateScreenshot() } else { Revision.present() }
        }
    }

    static func save(_ name: String, _ image: UIImage) {
        let url = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent(name)
        try? image.pngData()?.write(to: url)
        demoLog.info("wrote \(url.path, privacy: .public) \(Int(image.size.width * image.scale), privacy: .public)x\(Int(image.size.height * image.scale), privacy: .public)")
    }

    static func script() -> RevisionDebugScript {
        var script = RevisionDebugScript()
        let sample = env["REVISION_SAMPLE"] ?? ""
        if sample == "spoken" { speak(&script) } else if !sample.isEmpty { script.draft = draft(sample) }
        script.mode = env["REVISION_MODE"].flatMap(RevisionReviewMode.init(rawValue:))
        if env["REVISION_STEP"] == "confirm" { script.step = .confirm }
        script.message = env["REVISION_MESSAGE"]
        script.sampleSignIn = flag("REVISION_SAMPLE_SIGNIN")
        script.autoSend = flag("REVISION_AUTOSEND")
        return script
    }

    /// What a tester drawing and talking on the Today tab leaves behind.
    static func speak(_ script: inout RevisionDebugScript) {
        func say(_ text: String, at start: Double) {
            script.spoken += text.split(separator: " ").enumerated().map { SpokenWord(String($1), start: start + Double($0) * 0.3, end: start + Double($0) * 0.3 + 0.28) }
        }
        let circle = (0...24).map { step -> CGPoint in
            let angle = Double(step) / 24 * 2 * .pi
            return CGPoint(x: 0.26 + 0.2 * cos(angle), y: 0.385 + 0.03 * sin(angle))
        }
        script.ink.append((RevisionMarkup(tool: .pen, points: circle), 0, 1.4))
        say("um this should come before the review.", at: 0.6)
        script.ink.append((RevisionMarkup(tool: .pen, points: (0...10).map { CGPoint(x: 0.12 + 0.03 * Double($0), y: 0.46) }), 5, 5.8))
        say("and this name is wrong.", at: 6)
        say("overall the list feels slow to open.", at: 14)
    }

    static func draft(_ sample: String) -> RevisionDraft {
        var draft = RevisionDraft()
        let pins = ["pins", "pins-collapsed", "all"].contains(sample)
        let markup = ["markup", "all"].contains(sample)
        if pins {
            draft.tap(x: 0.78, y: 0.30)
            draft.focusedText = "The forecast says clearing, but the icon still shows clouds."
            draft.collapse()
            draft.drag(from: CGPoint(x: 0.06, y: 0.47), to: CGPoint(x: 0.94, y: 0.58))
            draft.focusedText = "These two rows should be swapped: lunch is before the review."
            if sample != "pins" { draft.collapse() }
        }
        if sample == "multi" {
            draft.syncPages(count: 3)
            _ = draft.select(page: 0)
            draft.tap(x: 0.5, y: 0.2)
            draft.focusedText = "First screen"
            draft.collapse()
            _ = draft.select(page: 2)
            draft.tap(x: 0.4, y: 0.5)
            draft.focusedText = "Third screen"
            draft.collapse()
            draft.addMarkup(RevisionMarkup(tool: .box, points: [CGPoint(x: 0.05, y: 0.55), CGPoint(x: 0.95, y: 0.65)]))
            _ = draft.select(page: 0)
        }
        if sample == "edges" {
            // One pin per anchored corner: open space, right edge, top edge, top-right.
            for (x, y) in [(0.40, 0.45), (0.99, 0.60), (0.20, 0.01), (0.99, 0.01)] {
                draft.tap(x: x, y: y)
                draft.focusedText = "Edge"
                draft.collapse()
            }
        }
        if markup {
            draft.addMarkup(RevisionMarkup(tool: .box, points: [CGPoint(x: 0.05, y: 0.62), CGPoint(x: 0.95, y: 0.70)]))
            draft.addMarkup(RevisionMarkup(tool: .pen, points: stride(from: 0.0, through: 1.0, by: 0.05).map {
                CGPoint(x: 0.12 + 0.7 * $0, y: 0.80 + 0.015 * sin($0 * 12))
            }))
            draft.addMarkup(RevisionMarkup(tool: .redact, points: [CGPoint(x: 0.27, y: 0.245), CGPoint(x: 0.84, y: 0.275)]))
        }
        return draft
    }
}
#endif
