#if os(macOS)
import AppKit
import Foundation
import Testing
@testable import Revision

/// The sheet keeps drawing for a few frames after the tray is emptied: the
/// fade after close, and the sent step after a send. Nothing it reads may
/// index the empty tray.
@MainActor
struct SheetCloseTests {
    struct NoTokens: RevisionTokenStore {
        func token() -> String? { nil }
        func login() -> String? { nil }
        func save(token: String, login: String?) {}
        func clear() {}
    }

    func model(screens: Int) -> RevisionSheetModel {
        let tray = RevisionTray()
        for _ in 0..<screens {
            tray.add(RevisionTray.Shot(image: NSImage(size: NSSize(width: 30, height: 60)), capturedAt: Date(), route: nil))
        }
        return RevisionSheetModel(tray: tray, select: screens - 1, relay: RevisionRelay(product: "demo", baseURL: relayURL), tokens: NoTokens(), route: nil, insets: NSEdgeInsetsZero, script: nil)
    }

    @Test func closingKeepsTheScreenshotsTheSheetStillDraws() {
        let model = model(screens: 1)
        model.close()
        #expect(model.shots.count == 1)
        #expect(model.screenshot.size == NSSize(width: 30, height: 60))
        #expect(model.corner(drawnWidth: 15) >= 0)
    }

    @Test func emptyingTheTrayElsewhereKeepsTheLastScreenshots() {
        let model = model(screens: 3)
        model.tray.clear()
        #expect(model.shots.count == 3)
        #expect(model.screenshot.size.width == 30)
    }
}
#endif
