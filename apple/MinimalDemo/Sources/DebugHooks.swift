#if DEBUG
@_spi(Debug) import Revision
import Foundation

/// REVISION_DEMO_STATE=sent-inbox opens the sheet on its sent step with the
/// receipt from fixtures/inbox-receipt.json. Nothing is sent, so no relay is needed.
@MainActor
enum DebugHooks {
    static func run() async {
        guard ProcessInfo.processInfo.environment["REVISION_DEMO_STATE"] == "sent-inbox" else { return }
        var script = RevisionDebugScript()
        script.mode = .pins   // skips GET /v1/settings
        script.sentReceipt = RevisionReceipt(
            issue: nil,
            entry: "0b9f6f3e-6d0a-4c51-9a55-2d5f8f1c7a10",
            number: 12,
            title: "The sort menu doesn't open",
            as: "inbox",
            screenshot: "stored"
        )
        Revision.nextDebugScript = script
        // Let the window settle so the capture shows it.
        try? await Task.sleep(for: .seconds(1))
        Revision.present()
    }
}
#endif
