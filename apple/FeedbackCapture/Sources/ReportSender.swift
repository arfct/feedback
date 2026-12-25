import AppKit
import RevisionKit

/// What a report knows beyond the sheet: how and where its first capture was made.
struct ReportContext {
    var screen: NSScreen?
    var mode: CaptureMode
    /// The envelopes tried so far, so a retried send replays instead of filing twice.
    var attempts = ReportAttempts()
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
        guard case .relay(let product, let adapter) = submission.destination else { throw .invalidReport("Choose a destination.") }
        let ctx = ReportEnvelope.Context.captured(
            app: submission.app,
            pageURL: submission.pageURL,
            device: DeviceInfo.current(screen: context.screen),
            custom: ["capture": .string(context.mode.rawValue)]
        )
        return try ReportEnvelope.build(
            product: product,
            createdAt: createdAt,
            message: submission.message,
            client: .init(name: Self.clientName, version: Self.clientVersion, kind: .system),
            screenshots: submission.screenshots,
            comments: submission.comments,
            context: ctx,
            routing: submission.assign || adapter != nil ? .init(assign: submission.assign ? true : nil, destination: adapter) : nil
        )
    }

    func submit(_ submission: FeedbackSubmission) async throws(FeedbackError) -> FeedbackReceipt {
        guard let token = submission.token else {
            throw .signInFailed("Sign in with GitHub to send from Feedback Capture: the relay files system reports as the signed-in person.")
        }
        let built = try envelope(for: submission)
        let (envelope, parts) = context?.attempts.resolve(built) ?? built
        log.info("sending \(envelope.id, privacy: .public) product=\(envelope.product, privacy: .public) bundleId=\(envelope.context?.surface?.bundleId ?? "-", privacy: .public) shots=\(parts.count, privacy: .public)")
        let receipt = try await relay().send(envelope, attachments: parts, token: token)
        log.info("sent \(receipt.id, privacy: .public) number=\(receipt.number ?? 0, privacy: .public) replayed=\(receipt.replayed ?? false, privacy: .public)")
        onSent(envelope, receipt)
        context = nil
        return receipt.sheetReceipt
    }
}
