import AppKit
import Revision

/// What a report knows beyond the sheet: how and where its first capture was made.
struct ReportContext {
    var screen: NSScreen?
    var mode: CaptureMode
    /// The envelopes tried so far, so a retried send replays instead of filing twice.
    var attempts = ReportAttempts()
}

/// Turns the sheet's Send into a version 2 envelope (client kind `system`) with one part per
/// screenshot, and posts it to the hosted relay, the local one, or both under one id.
@MainActor
final class ReportSender {
    nonisolated static let clientName = "feedback-capture-macos"

    var context: ReportContext?
    var relay: () -> RevisionRelay
    let local: LocalRelay
    let outbox: Outbox
    /// The GitHub token for hosted reports sent from the outbox.
    var token: () -> String? = { nil }
    var onSent: (ReportEnvelope, ReportReceipt) -> Void = { _, _ in }
    private var flushing = false

    init(local: LocalRelay = LocalRelay(), outbox: Outbox = Outbox(folder: Outbox.standard), relay: @escaping () -> RevisionRelay) {
        self.local = local
        self.outbox = outbox
        self.relay = relay
    }

    nonisolated static var clientVersion: String {
        Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "0.0.0"
    }

    func envelope(for submission: RevisionSubmission, createdAt: Date = Date()) throws(RevisionError) -> (envelope: ReportEnvelope, parts: [ReportPart]) {
        guard let context else { throw .invalidReport("Capture something first.") }
        let product: String, adapter: String?
        var facts: ReportEnvelope.Context.Local?
        switch submission.destination {
        case .relay(let name, let one): (product, adapter) = (name, one)
        case .agent(let project, let root, _):
            (product, adapter) = (project, "agent")
            facts = .init(root: root, signal: Revision.options?.signal(root: root))
        default: throw .invalidReport("Choose a destination.")
        }
        var ctx = ReportEnvelope.Context.captured(
            app: submission.app,
            pageURL: submission.pageURL,
            device: DeviceInfo.current(screen: context.screen),
            custom: ["capture": .string(context.mode.rawValue)]
        )
        ctx.local = facts
        var built = try ReportEnvelope.build(
            product: product,
            createdAt: createdAt,
            message: submission.message,
            client: .init(name: Self.clientName, version: Self.clientVersion, kind: .system),
            screenshots: submission.screenshots,
            comments: submission.comments,
            context: ctx,
            routing: submission.assign || adapter != nil ? .init(assign: submission.assign ? true : nil, destination: adapter) : nil
        )
        if let page = submission.page { built.envelope.fill(from: page) }
        return built
    }

    func submit(_ submission: RevisionSubmission) async throws(RevisionError) -> RevisionReceipt {
        if submission.token == nil, submission.destination?.hosted != nil {
            throw .signInFailed("Sign in with GitHub to send from Revision: the relay files system reports as the signed-in person.")
        }
        let built = try envelope(for: submission)
        let (envelope, parts) = context?.attempts.resolve(built) ?? built
        log.info("sending \(envelope.id, privacy: .public) product=\(envelope.product, privacy: .public) bundleId=\(envelope.context?.surface?.bundleId ?? "-", privacy: .public) shots=\(parts.count, privacy: .public)")
        let receipt: RevisionReceipt
        if case .agent(_, let root, let also) = submission.destination {
            receipt = try await submit(envelope, parts: parts, root: root, also: also, token: submission.token)
        } else {
            receipt = try await sendHosted(envelope, parts: parts, token: submission.token).sheetReceipt
        }
        context = nil
        return receipt
    }

    private func sendHosted(_ envelope: ReportEnvelope, parts: [ReportPart], token: String?) async throws(RevisionError) -> ReportReceipt {
        let receipt = try await relay().send(envelope, attachments: parts, token: token)
        log.info("sent \(receipt.id, privacy: .public) number=\(receipt.number ?? 0, privacy: .public) replayed=\(receipt.replayed ?? false, privacy: .public)")
        onSent(envelope, receipt)
        return receipt
    }

    // MARK: A local agent, alone or with a hosted product

    /// Up to two sends of one report. One that can't be made now goes to the outbox and
    /// doesn't stop the other. Throws only while the sheet still has the whole report.
    private func submit(_ envelope: ReportEnvelope, parts: [ReportPart], root: String, also: HostedProduct?, token: String?) async throws(RevisionError) -> RevisionReceipt {
        var lines: [String] = [], sent = false, agentHasIt = false
        var receipt = RevisionReceipt(issue: nil, entry: envelope.id, number: 0, as: "inbox")
        do throws(LocalRelay.Failure) {
            let (answer, project) = try await local.send(envelope, parts: parts, root: root)
            receipt = answer.sheetReceipt
            (sent, agentHasIt) = (true, true)
            recordLocal(envelope, answer, project: project.id)
            lines.append(project.listening > 0 ? "\(project.id): sent to the local agent." : "\(project.id): no agent is listening. The report will wait.")
        } catch {
            if let reason = error.waiting {
                try keep(.init(envelope: envelope, root: root), parts: parts)
                lines.append("\(envelope.product): \(reason). The report waits on this Mac.")
            } else {
                // Alone, the sheet still has the report and shows why.
                guard also != nil else { throw .invalidReport(Self.message(error)) }
                try keep(.init(envelope: envelope, root: root, problem: Self.message(error)), parts: parts)
                lines.append("\(envelope.product): \(Self.message(error)) The report waits on this Mac.")
            }
        }
        if let also {
            let hosted = envelope.hosted(also)
            do throws(RevisionError) {
                let answer = try await sendHosted(hosted, parts: parts, token: token)
                receipt = answer.sheetReceipt
                sent = true
                lines.append("\(also.product): sent\(answer.number.map { " as report \($0)" } ?? "").")
                if let url = answer.primaryURL { await link(envelope.id, url: url, agentHasIt: agentHasIt) }
            } catch {
                let problem = error.errorDescription ?? "The report wasn't sent."
                try keep(.init(envelope: hosted, relay: relay().baseURL, problem: Self.isTemporary(error) ? nil : problem), parts: parts)
                lines.append("\(also.product): not sent. \(problem) The report waits on this Mac.")
            }
        }
        Revision.options?.outcome = ReportOutcome(title: sent ? "Sent." : "Saved to send later.", lines: lines)
        return receipt
    }

    private func keep(_ entry: Outbox.Entry, parts: [ReportPart]) throws(RevisionError) {
        do { try outbox.add(entry, parts: parts) } catch {
            log.error("outbox write failed: \(error.localizedDescription, privacy: .public)")
            throw .invalidReport("The report could not be kept on this Mac. Try again.")
        }
        log.info("kept \(entry.key, privacy: .public)")
    }

    private func recordLocal(_ envelope: ReportEnvelope, _ receipt: ReportReceipt, project: String) {
        var envelope = envelope, receipt = receipt
        envelope.product = project
        // The local relay need not serve a page for a report, so there is nothing to open.
        receipt.statusUrl = nil
        onSent(envelope, receipt)
    }

    /// Adds the issue's address to the agent's copy, now or once the agent has it.
    private func link(_ id: String, url: String, agentHasIt: Bool) async {
        if var entry = outbox.entry("\(id).agent") {
            entry.link = url
            try? outbox.update(entry)
        } else if agentHasIt {
            do { try await local.link(id: id, url: url) } catch { log.error("link failed: \(String(describing: error), privacy: .public)") }
        }
    }

    private static func message(_ failure: LocalRelay.Failure) -> String {
        if case .refused(_, _, let message?) = failure { return message }
        return "The local relay refused the report."
    }

    private static func isTemporary(_ error: RevisionError) -> Bool {
        switch error {
        case .network, .rateLimited: true
        case .badResponse(let status), .rejected(let status, _, _): status >= 500
        default: false
        }
    }

    // MARK: Waiting reports

    /// Sends what waits. Refused reports go again only when the person asks, with `all`.
    func flush(all: Bool = false) async {
        guard !flushing else { return }
        flushing = true
        defer { flushing = false }
        for entry in outbox.entries where all || entry.problem == nil {
            guard let parts = try? outbox.parts(entry) else { continue }
            let problem = entry.isLocal ? await resendLocal(entry, parts) : await resendHosted(entry, parts)
            // Read again: a link may have been added, or the person discarded it meanwhile.
            guard problem != entry.problem, var current = outbox.entry(entry.key) else { continue }
            current.problem = problem
            try? outbox.update(current)
        }
    }

    /// Returns why the relay refused it. Nil when it was sent or still waits.
    private func resendLocal(_ entry: Outbox.Entry, _ parts: [ReportPart]) async -> String? {
        do throws(LocalRelay.Failure) {
            let (receipt, project) = try await local.send(entry.envelope, parts: parts, root: entry.root ?? "")
            recordLocal(entry.envelope, receipt, project: project.id)
            let link = outbox.entry(entry.key)?.link
            outbox.remove(entry)
            if let link { await self.link(entry.envelope.id, url: link, agentHasIt: true) }
            return nil
        } catch {
            return error.waiting == nil ? Self.message(error) : nil
        }
    }

    private func resendHosted(_ entry: Outbox.Entry, _ parts: [ReportPart]) async -> String? {
        // Never to another relay than the one it was written for.
        guard let token = token(), entry.relay == relay().baseURL else { return entry.problem }
        do throws(RevisionError) {
            let receipt = try await sendHosted(entry.envelope, parts: parts, token: token)
            outbox.remove(entry)
            if let url = receipt.primaryURL { await link(entry.envelope.id, url: url, agentHasIt: true) }
            return nil
        } catch {
            return Self.isTemporary(error) ? nil : error.errorDescription
        }
    }
}
