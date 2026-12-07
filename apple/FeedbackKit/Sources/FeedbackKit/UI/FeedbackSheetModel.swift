#if os(iOS) || os(macOS)
import SwiftUI

/// The sheet's state across its steps: edit, confirm, sent.
@MainActor @Observable
final class FeedbackSheetModel {
    enum Step: Equatable { case edit, confirm, sent(FeedbackReceipt) }
    enum SignIn: Equatable { case idle, starting, code(FeedbackDeviceCode), failed(String) }

    let screenshot: PlatformImage
    let relay: FeedbackRelay
    let tokens: any FeedbackTokenStore
    let route: String?
    let insets: PlatformInsets
    /// The display's corner radius in points, at full size.
    let cornerRadius: CGFloat
    let script: FeedbackDebugScript?

    var draft = FeedbackDraft()
    var step: Step = .edit
    var mode: FeedbackReviewMode = .pins
    var sending = false
    var error: String?
    var login: String?
    /// The login Send and assign assigns to, from the relay's settings.
    var assignee: String?
    /// Whether the signed-in sender can push to the product's repo, from whoami.
    var canWrite = false
    var signIn: SignIn = .idle
    /// Asks before closing a sheet that has comments or drawings.
    var confirmDiscard = false
    var onClose: () -> Void = {}

    /// The report's `meta.platform`.
    #if os(iOS)
    static let platform = "iOS"
    #else
    static let platform = "macOS"
    #endif

    @ObservationIgnored private var signInTask: Task<Void, Never>?

    init(screenshot: PlatformImage, relay: FeedbackRelay, tokens: any FeedbackTokenStore, route: String?, insets: PlatformInsets, cornerRadius: CGFloat = 0, script: FeedbackDebugScript?) {
        self.screenshot = screenshot
        self.relay = relay
        self.tokens = tokens
        self.route = route
        self.insets = insets
        self.cornerRadius = cornerRadius
        self.script = script
        login = tokens.token() == nil ? nil : tokens.login()
    }

    /// The corner radius for the screenshot drawn `width` points wide.
    func corner(drawnWidth width: CGFloat) -> CGFloat {
        DisplayCorner.scaled(cornerRadius, drawnWidth: width, screenWidth: screenshot.size.width)
    }

    var signedIn: Bool { login != nil }

    /// Runs once the sheet is on screen.
    func start() async {
        if let script { await run(script) }
        guard script?.mode == nil else { return }
        if let settings = try? await relay.settings() {
            mode = settings.reviewMode
            assignee = settings.assignee
            if mode == .markup, draft.comments.isEmpty, draft.markup.isEmpty { draft.tool = .draw(.pen) }
        }
        if let token = tokens.token(), let me = try? await relay.whoami(token: token) {
            tokens.save(token: token, login: me.login)
            login = me.login
            canWrite = me.canWrite
        }
    }

    private func run(_ script: FeedbackDebugScript) async {
        if let mode = script.mode {
            self.mode = mode
            draft.tool = mode == .markup ? .draw(.pen) : .comment
        }
        if let preset = script.draft {
            let tool = draft.tool
            draft = preset
            if preset.tool == .comment { draft.tool = tool }
        }
        if let message = script.message { draft.message = message }
        if script.sampleSignIn {
            signIn = .code(FeedbackDeviceCode(deviceCode: "sample", userCode: "WDJB-MJHT", verificationURI: "https://github.com/login/device", interval: 5, expiresIn: 900))
        }
        log.info("debug script comments=\(self.draft.comments.count, privacy: .public) markup=\(self.draft.markup.count, privacy: .public) mode=\(self.mode.rawValue, privacy: .public) signIn=\(script.sampleSignIn, privacy: .public) autoSend=\(script.autoSend, privacy: .public)")
        if let receipt = script.sentReceipt {
            step = .sent(receipt)
            return
        }
        if script.step == .confirm || script.autoSend {
            if script.autoSend { try? await Task.sleep(for: .seconds(1.5)) }
            goToConfirm()
        }
        if script.autoSend {
            try? await Task.sleep(for: .seconds(1.5))
            await send()
        }
    }

    // MARK: Steps

    func goToConfirm() {
        guard draft.prepareToSend() else { return }
        error = nil
        withAnimation(.snappy) { step = .confirm }
    }

    func backToEdit() {
        withAnimation(.snappy) { step = .edit }
    }

    func close() {
        signInTask?.cancel()
        onClose()
    }

    /// Close, or Discard? first when there is something to lose. Returns
    /// whether the sheet may close now.
    @discardableResult
    func requestClose() -> Bool {
        if step == .edit, draft.hasContent || draft.canUndo {
            confirmDiscard = true
            return false
        }
        signInTask?.cancel()
        return true
    }

    // MARK: Sending

    var canSend: Bool { draft.hasContent && !sending }

    /// Send and assign needs a signed-in sender who can push; the relay checks again.
    var canAssign: Bool { assignee != nil && signedIn && canWrite }

    /// - Parameter assign: Send and assign: the relay assigns the issue to `assignee`.
    func send(assign: Bool = false) async {
        guard !sending, !assign || canAssign else { return }
        sending = true
        error = nil
        defer { sending = false }
        let image = screenshot.bitmap
        let markup = draft.markup
        let encoded: FeedbackReport.Image? = await Task.detached(priority: .userInitiated) {
            image.flatMap { FeedbackImageEncoder.encode($0, markup: markup) }
        }.value
        guard let encoded else {
            error = FeedbackError.imageTooLarge.errorDescription
            log.error("send failed: the screenshot could not be encoded")
            return
        }
        let meta = FeedbackMetaBuilder.current(platform: Self.platform, route: route)
        var report = draft.report(image: encoded, pinMode: mode == .pins, meta: meta)
        report.assign = assign
        let token = tokens.token()
        do {
            let receipt = try await relay.send(report, token: token)
            log.info("sent number=\(receipt.number, privacy: .public) as=\(receipt.as, privacy: .public) issue=\(receipt.issue ?? "-", privacy: .public) entry=\(receipt.entry ?? "-", privacy: .public) image=\(encoded.mimeType, privacy: .public) bytes=\(encoded.data.count, privacy: .public) comments=\(report.comments.count, privacy: .public) markup=\(markup.count, privacy: .public) review=\(report.review, privacy: .public) assigned=\(receipt.assigned.map(String.init) ?? "-", privacy: .public)")
            withAnimation(.snappy) { step = .sent(receipt) }
        } catch .invalidToken {
            tokens.clear()
            login = nil
            canWrite = false
            error = FeedbackError.invalidToken.errorDescription
            log.error("send refused: the GitHub sign-in expired; signed out")
        } catch {
            self.error = error.errorDescription
            log.error("send failed: \(String(describing: error), privacy: .public)")
        }
    }

    // MARK: Sign-in

    func startSignIn() {
        signInTask?.cancel()
        signIn = .starting
        signInTask = Task {
            do {
                let code = try await relay.startDeviceFlow()
                signIn = .code(code)
                log.info("device code issued; waiting for GitHub")
                let token = try await FeedbackDeviceSignIn(relay: relay).waitForToken(code)
                let me = try? await relay.whoami(token: token)
                tokens.save(token: token, login: me?.login)
                login = me?.login ?? "GitHub user"
                canWrite = me?.canWrite ?? false
                signIn = .idle
                log.info("signed in")
            } catch is CancellationError {
                signIn = .idle
            } catch {
                let message = (error as? FeedbackError)?.errorDescription ?? "GitHub sign-in didn't finish."
                signIn = .failed(message)
                log.error("sign-in failed: \(message, privacy: .public)")
            }
        }
    }

    func cancelSignIn() {
        signInTask?.cancel()
        signInTask = nil
        signIn = .idle
    }

    func signOut() {
        tokens.clear()
        login = nil
        canWrite = false
        log.info("signed out")
    }
}
#endif
