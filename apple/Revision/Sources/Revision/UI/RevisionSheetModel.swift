#if os(iOS) || os(macOS)
import SwiftUI

/// The sheet's state across its steps: edit, confirm, sent. It works on the
/// tray's screenshots, one draft page each, with `draft.selected` on the canvas.
@MainActor @Observable
final class RevisionSheetModel {
    enum Step: Equatable { case edit, confirm, sent(RevisionReceipt), finished(LocalResult) }
    enum SignIn: Equatable { case idle, starting, code(RevisionDeviceCode), failed(String) }

    let tray: RevisionTray
    let relay: RevisionRelay
    let tokens: any RevisionTokenStore
    let route: String?
    let insets: PlatformInsets
    /// The display's corner radius in points, at full size.
    let cornerRadius: CGFloat
    let script: RevisionDebugScript?

    var draft = RevisionDraft()
    /// `maxScreenshots` from the relay's settings; nil sends only the selected screenshot.
    var maxScreenshots: Int?
    var step: Step = .edit
    var mode: RevisionReviewMode = .pins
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
    /// A stroke is under way on the canvas.
    @ObservationIgnored var drawing = false
    /// Waiting for the last words and reading the screenshots before the confirmation step.
    private(set) var preparing = false
    #if os(iOS)
    var listener = RevisionListener()
    #endif
    @ObservationIgnored private var settling: Task<Void, Never>?

    /// `Revision.submit`: sends the report itself (a version 2 envelope) instead of
    /// `POST /v1/reports`, and every screenshot goes.
    var submit: Revision.Submit? {
        didSet { if submit != nil { maxScreenshots = RevisionLimits.maxScreenshots } }
    }

    /// `Revision.options`: the send step's App and Destination rows. Every screenshot goes.
    var options: RevisionReportOptions? {
        didSet {
            guard let options else { return }
            maxScreenshots = RevisionLimits.maxScreenshots
            if tokens.token() != nil { login = tokens.login() ?? "GitHub user" }
            options.onInvalidToken = { [weak self] in self?.signInExpired() }
        }
    }
    /// The one adapter the sent report went to, when the person chose one.
    private(set) var sentAdapter: String?

    /// The report's `meta.platform`.
    #if os(iOS)
    static let platform = "iOS"
    #else
    static let platform = "macOS"
    #endif

    @ObservationIgnored private var signInTask: Task<Void, Never>?

    /// - Parameter select: The screenshot to show first; nil keeps the kept draft's selection.
    init(tray: RevisionTray, select: Int? = nil, relay: RevisionRelay, tokens: any RevisionTokenStore, route: String?, insets: PlatformInsets, cornerRadius: CGFloat = 0, script: RevisionDebugScript?) {
        self.tray = tray
        lastShots = tray.items
        var draft = tray.draft ?? RevisionDraft()
        draft.syncPages(count: tray.count)
        if let select { draft.select(page: select) }
        self.draft = draft
        self.relay = relay
        self.tokens = tokens
        self.route = route
        self.insets = insets
        self.cornerRadius = cornerRadius
        self.script = script
        login = tokens.token() == nil ? nil : tokens.login()
    }

    /// The tray's screenshots, one per draft page. Once the tray is emptied
    /// (closed, discarded, sent), the last ones stay: the sheet still draws
    /// them while it fades out and on the sent step.
    var shots: [RevisionTray.Shot] {
        let items = tray.items
        guard !items.isEmpty else { return lastShots }
        lastShots = items
        return items
    }
    @ObservationIgnored private var lastShots: [RevisionTray.Shot]

    /// The selected screenshot.
    var screenshot: PlatformImage { shots[min(max(0, draft.selected), shots.count - 1)].image }

    /// The corner radius for the screenshot drawn `width` points wide.
    @ObservationIgnored private var settingsLoaded = false

    /// Reads the relay's settings: `maxScreenshots` and the assignee, and the review mode when `applyMode`.
    private func loadSettings(applyMode: Bool) async {
        guard let settings = try? await relay.settings() else { return }
        apply(settings, mode: applyMode)
    }

    private func apply(_ settings: RevisionSettings, mode applyMode: Bool) {
        settingsLoaded = true
        if submit == nil, options == nil { maxScreenshots = settings.maxScreenshots }
        assignee = settings.assignee
        log.info("settings maxScreenshots=\(settings.maxScreenshots.map(String.init) ?? "-", privacy: .public)")
        if applyMode {
            mode = settings.reviewMode
            if mode == .markup, draft.commentCount == 0, !draft.hasMarkup { draft.tool = .draw(.pen) }
        }
    }

    func corner(drawnWidth width: CGFloat) -> CGFloat {
        DisplayCorner.scaled(cornerRadius, drawnWidth: width, screenWidth: screenshot.size.width)
    }

    var signedIn: Bool { login != nil }

    /// Runs once the sheet is on screen.
    func start() async {
        startSettling()
        options?.refresh(token: tokens.token())
        if let script { await run(script) }
        if let options {
            // The review mode of the product suggested at capture, unless the person is past drawing.
            guard signedIn, let product = options.destination?.product,
                  let settings = try? await options.relay.with(product: product).settings(), step == .edit else { return }
            apply(settings, mode: script?.mode == nil)
            return
        }
        await loadSettings(applyMode: script?.mode == nil)
        if let token = tokens.token(), let me = try? await relay.whoami(token: token) {
            tokens.save(token: token, login: me.login)
            login = me.login
            canWrite = me.canWrite
        }
    }

    /// Reads who Send can assign to for the chosen product. Local destinations ask nothing.
    func loadDestination() async {
        guard let options else { return }
        assignee = nil
        canWrite = false
        guard let product = options.destination?.product, let token = tokens.token() else { return }
        let relay = options.relay.with(product: product)
        let settings = try? await relay.settings()
        let me = try? await relay.whoami(token: token)
        guard !Task.isCancelled, options.destination?.product == product else { return }
        assignee = settings?.assignee
        canWrite = me?.canWrite ?? false
        if let me, me.login != login {
            tokens.save(token: token, login: me.login)
            login = me.login
        }
    }

    private func signInExpired() {
        tokens.clear()
        login = nil
        canWrite = false
        options?.refresh(token: nil)
        error = options == nil ? RevisionError.invalidToken.errorDescription : "Your GitHub sign-in expired. Sign in again to send."
    }

    private func run(_ script: RevisionDebugScript) async {
        if let mode = script.mode {
            self.mode = mode
            draft.tool = mode == .markup ? .draw(.pen) : .comment
        }
        if let preset = script.draft {
            let tool = draft.tool
            draft = preset
            draft.syncPages(count: tray.count)
            if preset.tool == .comment { draft.tool = tool }
        }
        if let message = script.message { draft.message = message }
        if script.sampleSignIn {
            signIn = .code(RevisionDeviceCode(deviceCode: "sample", userCode: "WDJB-MJHT", verificationURI: "https://github.com/login/device", interval: 5, expiresIn: 900))
        }
        log.info("debug script comments=\(self.draft.comments.count, privacy: .public) markup=\(self.draft.markup.count, privacy: .public) mode=\(self.mode.rawValue, privacy: .public) signIn=\(script.sampleSignIn, privacy: .public) autoSend=\(script.autoSend, privacy: .public)")
        if let receipt = script.sentReceipt {
            step = .sent(receipt)
            return
        }
        if !script.spoken.isEmpty || !script.ink.isEmpty {
            let origin = Self.now
            for ink in script.ink { draft.addInk(ink.shape, start: origin + ink.start, end: origin + ink.end) }
            draft.hear(script.spoken.map { SpokenWord($0.text, start: origin + $0.start, end: origin + $0.end) })
            draft.settleSpeech(now: origin, all: true)
        }
        if script.step == .confirm || script.autoSend {
            if script.autoSend { try? await Task.sleep(for: .seconds(1.5)) }
            await prepareConfirm()
        }
        if script.autoSend {
            try? await Task.sleep(for: .seconds(1.5))
            await send()
        }
    }

    // MARK: Steps

    func goToConfirm() {
        Task { await prepareConfirm() }
    }

    func prepareConfirm() async {
        guard !preparing else { return }
        preparing = true
        defer { preparing = false }
        #if os(iOS)
        await listener.finish()
        #endif
        draft.settleSpeech(now: Self.now, all: true)
        guard draft.prepareToSend() else { return }
        for page in draft.pagesWithMarks where shots.indices.contains(page) {
            guard let bitmap = shots[page].image.bitmap else { continue }
            let words = await ScreenText.words(in: bitmap, markup: draft.pages[page].markup)
            draft.describeMarks(page: page, words: words, aspect: CGFloat(bitmap.height) / CGFloat(max(1, bitmap.width)))
        }
        error = nil
        withAnimation(.snappy) { step = .confirm }
    }

    // MARK: Speaking

    /// The clock of touches and spoken words: seconds since boot.
    static var now: TimeInterval { ProcessInfo.processInfo.systemUptime }

    /// Moves what was said into comments a moment after it is said.
    private func startSettling() {
        #if os(iOS)
        listener.onWords = { [weak self] in self?.draft.hear($0) }
        settling = Task { [weak self] in
            while !Task.isCancelled {
                try? await Task.sleep(for: .milliseconds(250))
                guard let self else { return }
                if step == .edit, !draft.speech.waiting.isEmpty { draft.settleSpeech(now: Self.now, drawing: drawing) }
            }
        }
        #endif
    }

    private func stopListening() {
        settling?.cancel()
        #if os(iOS)
        listener.cancel()
        #endif
    }

    #if os(iOS)
    func toggleListening() {
        RevisionPreferences.listens = !listener.isOn
        if listener.isOn { Task { await listener.finish() } } else { listener.start() }
    }

    /// The words on their way to a comment, or why there are none.
    var caption: String? {
        if case .problem(let message) = listener.state { return message }
        let words = [draft.speech.waiting, listener.unsettled].filter { !$0.isEmpty }.joined(separator: " ")
        if !words.isEmpty { return words }
        return listener.state == .starting ? "Starting the microphone…" : listener.state == .listening ? "Listening" : nil
    }
    #endif

    func backToEdit() {
        withAnimation(.snappy) { step = .edit }
    }

    /// Closes the sheet and discards the report: the tray and draft are emptied.
    func close() {
        tray.clear()
        signInTask?.cancel()
        stopListening()
        onClose()
    }

    // MARK: Screenshots

    var canAddAnother: Bool { !tray.isFull }

    /// Set by "Add another": the sheet closes but the tray and draft stay.
    private(set) var kept = false

    /// "Add another": closes the sheet and keeps the draft with the tray, for the next screen.
    func addAnother() {
        draft.settleSpeech(now: Self.now, all: true)
        guard draft.collapse() else { return }
        stopListening()
        tray.draft = draft
        kept = true
        log.info("sheet closed to add another; tray=\(self.tray.count, privacy: .public) comments=\(self.draft.commentCount, privacy: .public)")
        signInTask?.cancel()
        onClose()
    }

    /// Shows another screenshot on the canvas.
    func select(_ page: Int) {
        withAnimation(.snappy) { _ = draft.select(page: page) }
    }

    /// Removes a screenshot with its comments and drawings. The last one stays.
    func remove(_ page: Int) {
        guard shots.count > 1, shots.indices.contains(page) else { return }
        withAnimation(.snappy) {
            draft.removePage(page)
            tray.remove(at: page)
        }
        log.info("removed screenshot \(page + 1, privacy: .public); tray=\(self.tray.count, privacy: .public)")
    }

    /// Close, or Discard? first when there is something to lose. Returns
    /// whether the sheet may close now.
    @discardableResult
    func requestClose() -> Bool {
        if step == .edit, draft.hasContent || draft.hasMarkup || shots.count > 1 {
            confirmDiscard = true
            return false
        }
        signInTask?.cancel()
        return true
    }

    // MARK: Sending

    var canSend: Bool {
        guard let options else { return draft.hasContent && !sending }
        guard let destination = options.destination, !sending else { return false }
        return destination.isLocal || (draft.hasContent && (signedIn || destination.hosted == nil))
    }

    /// Send, Copy or Save, after the destination.
    var sendTitle: String {
        switch options?.destination {
        case .copyImage: sending ? "Copying…" : "Copy"
        case .saveFile: sending ? "Saving…" : "Save"
        default: sending ? "Sending…" : "Send"
        }
    }

    /// Send and assign needs a signed-in sender who can push; the relay checks again.
    var canAssign: Bool {
        // Only GitHub has assignees.
        if let destination = options?.destination, destination.isLocal || (destination.adapter ?? "github") != "github" { return false }
        return assignee != nil && signedIn && canWrite
    }

    /// - Parameter assign: Send and assign: the relay assigns the issue to `assignee`.
    func send(assign: Bool = false) async {
        guard !sending, !assign || canAssign else { return }
        if options != nil, !canSend { return }
        sending = true
        error = nil
        defer { sending = false }
        let app = options?.app, pageURL = options?.pageURL, page = options?.sentPage, destination = options?.destination
        if let options, let destination, destination.isLocal {
            await deliver(to: destination, app: app, options: options)
            return
        }
        // Sent before the settings arrived: read them now, or only the selected screenshot goes.
        if !settingsLoaded, options == nil { await loadSettings(applyMode: false) }
        let current = draft
        let pages = current.pagesToSend(maxScreenshots: maxScreenshots).filter { shots.indices.contains($0) }
        let limit = RevisionLimits.imageBytes(screenshots: pages.count)
        let images = await encode(pages, of: current, limit: limit)
        guard images.count == pages.count, !images.isEmpty else {
            error = RevisionError.imageTooLarge.errorDescription
            log.error("send failed: a screenshot could not be encoded under \(limit, privacy: .public) bytes")
            return
        }
        let shotsSent = pages.map { RevisionReport.Shot(route: shots[$0].route, capturedAt: shots[$0].capturedAt) }
        let meta = RevisionMetaBuilder.current(platform: Self.platform, route: route)
        var report = current.report(images: images, shots: shotsSent, pinMode: mode == .pins, meta: meta, maxScreenshots: maxScreenshots)
        report.assign = assign
        let token = tokens.token()
        do throws(RevisionError) {
            let receipt: RevisionReceipt
            if let submit {
                let screenshots = zip(pages, images).map { page, image in
                    let shot = shots[page]
                    let size = RevisionImageEncoder.pixelSize(image.data) ?? (shot.image.pixelWidth, shot.image.pixelHeight)
                    let scale = shot.image.size.width > 0 ? Double(shot.image.pixelWidth) / Double(shot.image.size.width) : nil
                    return ReportEnvelope.Screenshot(data: image.data, mediaType: image.mimeType, pixelWidth: size.0, pixelHeight: size.1, scale: scale, capturedAt: shot.capturedAt, route: options?.keepsRoutes == false ? nil : shot.route)
                }
                receipt = try await submit(RevisionSubmission(message: report.message, comments: report.comments, screenshots: screenshots, assign: assign, token: token, app: app, pageURL: pageURL, destination: destination, page: page))
            } else if options != nil {
                throw RevisionError.invalidReport("Set Revision.submit with Revision.options.")
            } else {
                receipt = try await relay.send(report, token: token)
            }
            log.info("sent number=\(receipt.number, privacy: .public) as=\(receipt.as, privacy: .public) issue=\(receipt.issue ?? "-", privacy: .public) entry=\(receipt.entry ?? "-", privacy: .public) images=\(images.count, privacy: .public) bytes=\(images.reduce(0) { $0 + $1.data.count }, privacy: .public) comments=\(report.comments.count, privacy: .public) maxScreenshots=\(self.maxScreenshots.map(String.init) ?? "-", privacy: .public) review=\(report.review, privacy: .public) assigned=\(receipt.assigned.map(String.init) ?? "-", privacy: .public)")
            sentAdapter = destination?.adapter
            if let options, let destination { options.onDelivered(app, destination) }
            tray.clear()
            withAnimation(.snappy) { step = .sent(receipt) }
        } catch .invalidToken {
            signInExpired()
            log.error("send refused: the GitHub sign-in expired; signed out")
        } catch {
            self.error = error.errorDescription
            log.error("send failed: \(String(describing: error), privacy: .public)")
        }
    }

    /// The pages' screenshots with their drawings burned in; fewer when one can't be encoded.
    private func encode(_ pages: [Int], of draft: RevisionDraft, limit: Int) async -> [RevisionReport.Image] {
        let inputs = pages.map { (bitmap: shots[$0].image.bitmap, markup: draft.pages[$0].markup) }
        let encoded: [RevisionReport.Image?] = await Task.detached(priority: .userInitiated) {
            inputs.map { input in input.bitmap.flatMap { RevisionImageEncoder.encode($0, markup: input.markup, limit: limit) } }
        }.value
        return encoded.compactMap { $0 }
    }

    /// Copies or saves every screenshot at full size. Nothing goes to the relay.
    private func deliver(to destination: ReportDestination, app: ReportedApp?, options: RevisionReportOptions) async {
        let pages = draft.pages.indices.filter { shots.indices.contains($0) }
        let images = await encode(pages, of: draft, limit: .max)
        guard images.count == pages.count, !images.isEmpty else {
            error = "The image could not be made. Try again."
            return
        }
        let result: LocalResult
        if destination == .copyImage {
            guard options.local.copy(images) else {
                error = "The image could not be copied. Try again."
                return
            }
            result = .copied(images.count)
        } else {
            do {
                let name = LocalDelivery.suggestedName(app: app?.title, date: shots[0].capturedAt)
                // Cancelled: back to the send step as it was.
                guard let urls = try await options.local.save(images, name) else { return }
                result = .saved(urls)
            } catch {
                self.error = "The image could not be saved. \(error.localizedDescription)"
                return
            }
        }
        log.info("local destination finished images=\(images.count, privacy: .public)")
        options.onDelivered(app, destination)
        tray.clear()
        withAnimation(.snappy) { step = .finished(result) }
    }

    // MARK: Sign-in

    func startSignIn() {
        signInTask?.cancel()
        signIn = .starting
        signInTask = Task {
            do {
                // A browser sign-in is good for one product, so an app that offers several, or keeps
                // its sign-in in a store of its own choosing, takes GitHub's code instead.
                if options == nil, (tokens as? KeychainTokenStore)?.isShared == false, await relay.offersBrowserSignIn(app: RevisionRelay.appID) {
                    let granted = try await RevisionBrowserSignIn().signIn(relay: relay, app: RevisionRelay.appID)
                    let me = try? await relay.whoami(token: granted.token)
                    try Task.checkCancellation()
                    tokens.save(token: granted.token, login: granted.login)
                    login = granted.login ?? "GitHub user"
                    canWrite = me?.canWrite ?? false
                    signIn = .idle
                    log.info("signed in through the browser")
                    return
                }
                let code = try await relay.startDeviceFlow()
                signIn = .code(code)
                log.info("device code issued; waiting for GitHub")
                let token = try await RevisionDeviceSignIn(relay: relay).waitForToken(code)
                let me = try? await relay.whoami(token: token)
                tokens.save(token: token, login: me?.login)
                login = me?.login ?? "GitHub user"
                canWrite = me?.canWrite ?? false
                signIn = .idle
                options?.refresh(token: token)
                log.info("signed in")
            } catch is CancellationError {
                signIn = .idle
            } catch {
                let message = (error as? RevisionError)?.errorDescription ?? "GitHub sign-in didn't finish."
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
        if let token = tokens.token() { Task { [relay] in await relay.endSignIn(token: token) } }
        tokens.clear()
        login = nil
        canWrite = false
        options?.refresh(token: nil)
        log.info("signed out")
    }
}
#endif
