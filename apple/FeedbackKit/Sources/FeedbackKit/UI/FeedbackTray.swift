#if os(iOS) || os(macOS)
import SwiftUI

/// The screenshots collected for the next report: each shake, "Add this
/// screen", or `Feedback.present()` appends one, up to
/// `FeedbackLimits.maxScreenshots`. Memory only; emptied when the report is
/// sent or discarded. "Add another" leaves the sheet's draft here, one page
/// per screenshot, for the next sheet.
@MainActor @Observable
final class FeedbackTray {
    struct Shot {
        let image: PlatformImage
        let capturedAt: Date
        let route: String?
    }

    private(set) var items: [Shot] = []
    /// The sheet's draft, kept between sheets; nil when there is none.
    var draft: FeedbackDraft?

    var count: Int { items.count }
    var isFull: Bool { items.count >= FeedbackLimits.maxScreenshots }

    /// Appends a capture; false when the tray is full.
    @discardableResult
    func add(_ shot: Shot) -> Bool {
        guard !isFull else { return false }
        items.append(shot)
        return true
    }

    func remove(at index: Int) {
        guard items.indices.contains(index) else { return }
        items.remove(at: index)
    }

    func clear() {
        items = []
        draft = nil
    }
}
#endif
