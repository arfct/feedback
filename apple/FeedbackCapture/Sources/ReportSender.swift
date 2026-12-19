import AppKit
import FeedbackKit

/// What a report knows beyond the sheet: the product and where the first capture came from.
struct ReportContext {
    var product: String
    var app: CapturedApp?
    var windowTitle: String?
    var pageURL: URL?
    var screen: NSScreen?
    var mode: CaptureMode
    /// The envelope id, made once per report so a retried send replays instead of filing twice.
    var reportId = UUID().uuidString.lowercased()
}

/// Turns the sheet's Send into a version 2 envelope (client kind `system`)
/// and `POST /v2/reports` with one part per screenshot.
@MainActor
final class ReportSender {
    static let clientName = "feedback-capture-macos"

    var context: ReportContext?
    var relay: () -> FeedbackRelay
    var onSent: (ReportEnvelope, ReportReceipt) -> Void = { _, _ in }

    init(relay: @escaping () -> FeedbackRelay) {
        self.relay = relay
    }

    static var clientVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.0.0"
    }

    func envelope(for submission: FeedbackSubmission, createdAt: Date = Date()) throws(FeedbackError) -> (envelope: ReportEnvelope, parts: [ReportPart]) {
        guard let context else { throw .invalidReport("Capture something first.") }
        let app = context.app
        let surface = ReportEnvelope.Context.Surface(
            kind: app == nil ? .system : .app,
            bundleId: app?.bundleId,
            appName: app?.name,
            windowTitle: context.windowTitle?.isEmpty == false ? context.windowTitle : nil
        )
        let ctx = ReportEnvelope.Context(
            app: app?.contextApp,
            surface: surface,
            page: context.pageURL.map { .init(url: $0.absoluteString) },
            device: DeviceInfo.current(screen: context.screen),
            custom: ["capture": .string(context.mode.rawValue)]
        )
        return try ReportEnvelope.build(
            id: context.reportId,
            product: context.product,
            createdAt: createdAt,
            message: submission.message,
            client: .init(name: Self.clientName, version: Self.clientVersion, kind: .system),
            screenshots: submission.screenshots,
            comments: submission.comments,
            context: ctx,
            routing: submission.assign ? .init(assign: true) : nil
        )
    }

    func submit(_ submission: FeedbackSubmission) async throws(FeedbackError) -> FeedbackReceipt {
        guard let token = submission.token else {
            throw .signInFailed("Sign in with GitHub to send from Feedback Capture: the relay files system reports as the signed-in person.")
        }
        let (envelope, parts) = try envelope(for: submission)
        log.info("sending \(envelope.id, privacy: .public) product=\(envelope.product, privacy: .public) bundleId=\(envelope.context?.surface?.bundleId ?? "-", privacy: .public) shots=\(parts.count, privacy: .public)")
        let receipt = try await relay().send(envelope, attachments: parts, token: token)
        log.info("sent \(receipt.id, privacy: .public) number=\(receipt.number ?? 0, privacy: .public) replayed=\(receipt.replayed ?? false, privacy: .public)")
        onSent(envelope, receipt)
        context = nil
        return receipt.sheetReceipt
    }
}
