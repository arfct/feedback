#if os(iOS) || os(macOS)
import SwiftUI
#if os(macOS)
import AppKit
import UniformTypeIdentifiers
#else
import UIKit
#endif

/// The App and Destination rows of the send step. An app that captures other
/// apps sets `Revision.options` for each report, together with
/// `Revision.submit`. Without it the sheet has neither row.
///
/// The two choices are independent: an app may suggest a destination, but
/// never replaces one the person picked.
@MainActor @Observable
public final class RevisionReportOptions {
    /// The app that was in front at capture.
    public let detected: ReportedApp?
    /// The detected app, then the others.
    public let apps: [ReportedApp]
    public private(set) var app: ReportedApp?
    public private(set) var destination: ReportDestination?
    /// The person chose the destination, so no suggestion replaces it.
    public private(set) var destinationPicked = false
    public private(set) var products: [ProductSummary] = []
    public private(set) var loading = false
    /// Why the products could not be listed.
    public private(set) var problem: String?

    /// The local relay's projects. Nil without a running relay.
    public private(set) var found: LocalAgents.Found?
    /// The page's context from the browser extension.
    public private(set) var page: PageContext?
    /// A context whose title is not the captured window's: the person says whether it is the page.
    public private(set) var pageQuestion: PageContext?
    /// Under the page address, such as how to have it filled in.
    public var pageHint: String?
    /// What happened at each place. `Revision.submit` sets it when a local agent was one of them.
    public var outcome: ReportOutcome?

    /// Lists and resolves products. Its own `product` is not used.
    @ObservationIgnored public var relay: RevisionRelay
    @ObservationIgnored let local: LocalDelivery
    /// Finds local projects. Nil leaves local agents out.
    @ObservationIgnored let agents: LocalAgents?
    /// The destination last used for an app, or for no app.
    @ObservationIgnored let remembered: (ReportedApp?) -> ReportDestination?
    /// Called after a report was sent, copied or saved.
    @ObservationIgnored let onDelivered: (ReportedApp?, ReportDestination) -> Void

    /// The relay refused the token while listing products.
    @ObservationIgnored var onInvalidToken: () -> Void = {}
    @ObservationIgnored private var token: String?
    /// `products` is the relay's answer, not the empty list from before it.
    @ObservationIgnored private var listed = false
    /// The one product set up for the app or page, by the relay's answer.
    private var hostedMatch: String?
    /// The page address was given, so what it leads to replaces the browser's remembered destination.
    @ObservationIgnored private var pageDecides = false
    @ObservationIgnored private var addresses: [String: String] = [:]
    @ObservationIgnored private(set) var listing: Task<Void, Never>?
    @ObservationIgnored private(set) var resolving: Task<Void, Never>?

    public init(
        relay: RevisionRelay,
        detected: ReportedApp?,
        others: [ReportedApp] = [],
        local: LocalDelivery = .system,
        agents: LocalAgents? = nil,
        remembered: @escaping (ReportedApp?) -> ReportDestination? = { _ in nil },
        onDelivered: @escaping (ReportedApp?, ReportDestination) -> Void = { _, _ in }
    ) {
        self.relay = relay
        self.detected = detected
        var seen = Set<String>()
        apps = (([detected].compactMap { $0 }) + others.map { other in
            var other = other
            other.windowTitle = nil
            return other
        }).filter { seen.insert($0.id).inserted }
        self.local = local
        self.agents = agents
        self.remembered = remembered
        self.onDelivered = onDelivered
        app = detected
        destination = remembered(detected)
    }

    // MARK: App

    /// - Parameter id: An app's id, or nil for None.
    public func choose(app id: String?) {
        guard id != app?.id else { return }
        app = apps.first { $0.id == id }
        pageAddress = app.flatMap { addresses[$0.id] } ?? ""
        pageDecides = false
        suggest()
    }

    /// The captures' own titles belong to the detected app, so they go only with it.
    var keepsRoutes: Bool { app != nil && app?.id == detected?.id }

    /// A browser's page address, typed or pasted by the person.
    public var pageAddress = "" {
        didSet { if let app { addresses[app.id] = pageAddress } }
    }

    /// `pageAddress` as a web address. Nil unless the chosen app is a browser.
    public var pageURL: URL? {
        let text = pageAddress.trimmingCharacters(in: .whitespacesAndNewlines)
        guard app?.isBrowser == true, !text.isEmpty,
              let url = URL(string: text.contains("://") ? text : "https://\(text)"),
              ["http", "https"].contains(url.scheme?.lowercased()), url.host?.isEmpty == false
        else { return nil }
        return url
    }

    /// The extension's answer, while the address is still the one it gave.
    var sentPage: PageContext? {
        guard let page, app != nil, app?.id == detected?.id, pageAddress == page.url else { return nil }
        return page
    }

    /// Takes the extension's answer for the detected browser. It fills the address in only when
    /// the page's title is part of the window's and the person hasn't typed another address.
    public func receive(_ answer: PageContext) {
        guard let detected, detected.isBrowser, let url = answer.url else { return }
        let typed = addresses[detected.id] ?? ""
        if answer.matches(windowTitle: detected.windowTitle), typed.isEmpty || typed == url {
            use(answer)
        } else {
            pageQuestion = answer
        }
    }

    public func answerPageQuestion(_ isThePage: Bool) {
        if isThePage, let pageQuestion { use(pageQuestion) }
        pageQuestion = nil
    }

    private func use(_ answer: PageContext) {
        guard let detected, let url = answer.url else { return }
        page = answer
        addresses[detected.id] = url
        guard app?.id == detected.id else { return }
        pageAddress = url
        resolvePage()
    }

    // MARK: Destination

    public func choose(destination: ReportDestination) {
        // Picking the shown choice again keeps what it is also sent to.
        guard destination != self.destination?.primary else { return destinationPicked = true }
        self.destination = destination
        destinationPicked = true
    }

    static var localDestinations: [ReportDestination] {
        #if os(macOS)
        [.copyImage, .saveFile]
        #else
        [.copyImage]
        #endif
    }

    /// The detected projects, then the other registered ones, then the chosen one if neither has it.
    var agentChoices: [ReportDestination] {
        var roots = Set<String>()
        let known = ((found?.detected ?? []) + (found?.projects ?? [])).filter { roots.insert($0.root).inserted }
        let choices = known.map { ReportDestination.agent(project: $0.id, root: $0.root) }
        guard case .agent(let project, let root, _) = destination, !roots.contains(root) else { return choices }
        return [.agent(project: project, root: root)] + choices
    }

    /// The relay's answer for a folder. The registered project knows its hosted product, the detected one its evidence.
    private func project(root: String) -> LocalProject? {
        let detected = found?.detected.first { $0.root == root }
        guard var project = found?.projects.first(where: { $0.root == root }) else { return detected }
        project.evidence = detected?.evidence ?? []
        return project
    }

    /// The strongest signal that led to a folder. Nil when only the person did.
    public func signal(root: String) -> String? {
        project(root: root)?.strength.map { LocalProject.signals[$0] }
    }

    /// One line on the chosen local project: where it is, and whether an agent waits for the report.
    var agentNote: String? {
        guard case .agent(_, let root, _) = destination else { return nil }
        guard found != nil else {
            return "The local relay isn't running. The report will wait on this Mac. To start the relay: \(agents?.startCommand ?? "")"
        }
        let project = project(root: root)
        let folder = (root as NSString).abbreviatingWithTildeInPath
        let place = switch signal(root: root) {
        case "port": "Served from \(folder)."
        case "build-path": "Built from \(folder)."
        default: "In \(folder)."
        }
        return (project?.listening ?? 0) > 0 ? place : "\(place) No agent is listening. The report will wait."
    }

    /// What the chosen destination can also be sent to, as it reads after "Also send to".
    var alsoTitle: String? {
        switch destination {
        case .agent: alsoHosted.map { hosted in hosted.adapter.map { "\(hosted.product): \(ReportDestination.adapterName($0))" } ?? hosted.product }
        case .relay: alsoAgent.map { "the local agent in \($0.id)" }
        default: nil
        }
    }

    var also: Bool {
        if case .agent(_, _, .some) = destination { true } else { false }
    }

    private var alsoHosted: HostedProduct? {
        guard case .agent(_, let root, let also) = destination else { return nil }
        if let also { return also }
        if let project = project(root: root), let linked = products.first(where: { project.isLinked(to: $0) }) { return HostedProduct(product: linked.name) }
        guard LocalProject.strongest(found?.detected ?? [])?.root == root else { return nil }
        return hostedMatch.map { HostedProduct(product: $0) }
    }

    private var alsoAgent: LocalProject? {
        guard case .relay(let product, _) = destination else { return nil }
        if let match = LocalProject.strongest(found?.detected ?? []) { return match }
        guard let summary = products.first(where: { $0.name == product }) else { return nil }
        let linked = (found?.projects ?? []).filter { $0.isLinked(to: summary) }
        return linked.count == 1 ? linked[0] : nil
    }

    /// Adds the other place, or takes the hosted one away again.
    func setAlso(_ on: Bool) {
        if case .agent(let project, let root, _) = destination {
            destination = .agent(project: project, root: root, also: on ? alsoHosted : nil)
        } else if on, let project = alsoAgent, let hosted = destination?.hosted {
            destination = .agent(project: project.id, root: project.root, also: hosted)
        }
        destinationPicked = true
    }

    /// The relay's choices. One remembered from before is listed even while the relay's list is not here.
    var relayChoices: [ReportDestination] {
        let listed = products.flatMap(\.choices)
        guard case .relay = destination, let destination, !listed.contains(destination) else { return listed }
        return [destination] + listed
    }

    /// How a choice reads in the menu: a product with several destinations says that it means all of them.
    func title(_ choice: ReportDestination) -> String {
        if case .relay(let product, nil) = choice, let summary = products.first(where: { $0.name == product }), summary.choices.count > 1 {
            return "\(product): all destinations"
        }
        if case .agent(_, let root, _) = choice {
            if found == nil { return "\(choice.title), relay not running" }
            if project(root: root)?.listening ?? 0 == 0 { return "\(choice.title), not listening" }
        }
        return choice.title
    }

    /// Lists the products `token` can read; signed out, there are none.
    func refresh(token: String?) {
        self.token = token
        listed = false
        listing?.cancel()
        problem = nil
        guard let token else {
            products = []
            loading = false
            if agents != nil { detect() }
            return
        }
        loading = true
        listing = Task {
            do throws(RevisionError) {
                let list = try await relay.products(token: token)
                guard !Task.isCancelled else { return }
                products = list
                listed = true
                dropUnlisted()
                if destination == nil { suggest() }
            } catch {
                guard !Task.isCancelled else { return }
                log.error("products failed: \(String(describing: error), privacy: .public)")
                if error == .invalidToken { return onInvalidToken() }
                problem = "The products could not be listed."
            }
            loading = false
        }
        if destination == nil { suggest() } else if agents != nil { detect() }
    }

    func retry() { refresh(token: token) }

    /// A remembered product or adapter the relay no longer lists would be
    /// refused, so it is cleared. An adapter is not widened to all of the
    /// product's destinations: the person chooses again.
    private func dropUnlisted() {
        if case .agent(let project, let root, let also?) = destination, listed,
           !products.contains(where: { $0.name == also.product && (also.adapter == nil || $0.destinations.contains(also.adapter!)) }) {
            destination = .agent(project: project, root: root)
        }
        guard listed, case .relay(let product, let adapter) = destination else { return }
        guard let summary = products.first(where: { $0.name == product }) else {
            destination = nil
            destinationPicked = false
            return
        }
        guard let adapter else { return }
        if summary.destinations == [adapter] {
            destination = .relay(product: product)
        } else if !summary.destinations.contains(adapter) {
            destination = nil
            destinationPicked = false
        }
    }

    /// Suggests the chosen app's last destination, else the one product set up for it.
    private func suggest() {
        resolving?.cancel()
        guard !destinationPicked else { return }
        destination = remembered(app)
        dropUnlisted()
        detect()
    }

    /// The page address's origin. Nil unless the chosen app is a browser.
    private var pageOrigin: String? {
        guard let url = pageURL, let scheme = url.scheme, let host = url.host else { return nil }
        return "\(scheme)://\(host)\(url.port.map { ":\($0)" } ?? "")"
    }

    /// Suggests what the page address's origin leads to.
    func resolvePage() {
        guard pageOrigin != nil else { return }
        pageDecides = true
        detect()
    }

    /// Asks the local relay and the hosted one what the app or the page belongs to, and
    /// suggests it when nothing is suggested yet, or in place of an earlier suggestion.
    private func detect() {
        resolving?.cancel()
        let app = app, origin = pageOrigin, replacing = pageDecides
        let bundleId = app?.isBrowser == false ? app?.bundleId : nil
        let hostedToken = !destinationPicked && (replacing || destination == nil) && (origin ?? bundleId) != nil ? token : nil
        guard agents != nil || hostedToken != nil else { return }
        hostedMatch = nil
        resolving = Task {
            async let hosted = resolveHosted(bundleId: bundleId, origin: origin, token: hostedToken)
            if let agents {
                let found = await agents.find(app, origin)
                guard !Task.isCancelled else { return }
                self.found = found
                dropMissingAgent()
            }
            let match = await hosted
            guard !Task.isCancelled else { return }
            hostedMatch = match
            guard !destinationPicked, replacing || destination == nil else { return }
            // A waiting agent first, then the hosted product, then an agent that may come later.
            let agent = LocalProject.strongest(found?.detected ?? [])
            if let agent, agent.listening > 0 || match == nil {
                destination = .agent(project: agent.id, root: agent.root)
            } else if let match {
                destination = .relay(product: match)
            }
        }
    }

    private func resolveHosted(bundleId: String?, origin: String?, token: String?) async -> String? {
        guard let token, let matches = try? await relay.resolveProducts(bundleId: bundleId, origin: origin, token: token), matches.count == 1 else { return nil }
        return matches[0].name
    }

    /// A remembered project the running relay no longer knows is cleared, as an unlisted product is.
    private func dropMissingAgent() {
        guard let found, case .agent(_, let root, _) = destination,
              !(found.projects + found.detected).contains(where: { $0.root == root }) else { return }
        destination = nil
        destinationPicked = false
    }
}

/// The sent step's title and one line for each place the report went.
public struct ReportOutcome: Equatable, Sendable {
    public var title: String
    public var lines: [String]
    public init(title: String, lines: [String]) {
        self.title = title
        self.lines = lines
    }
}

/// What a local destination does with the finished images.
@MainActor
public struct LocalDelivery {
    /// Puts every image on the pasteboard; false when it refused them.
    public var copy: @MainActor ([RevisionReport.Image]) -> Bool
    /// Saves every image, asking where, under a suggested name without an
    /// extension. Nil when the person cancelled.
    public var save: @MainActor ([RevisionReport.Image], String) async throws -> [URL]?

    public init(copy: @escaping @MainActor ([RevisionReport.Image]) -> Bool, save: @escaping @MainActor ([RevisionReport.Image], String) async throws -> [URL]?) {
        self.copy = copy
        self.save = save
    }

    static func fileExtension(_ image: RevisionReport.Image) -> String { image.mimeType == "image/jpeg" ? "jpg" : "png" }

    /// Such as `Notes Example 2026-12-24 at 13.52.10`.
    static func suggestedName(app: String?, date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd 'at' HH.mm.ss"
        let name = (app ?? "Capture").components(separatedBy: CharacterSet(charactersIn: "/:\\").union(.controlCharacters)).joined(separator: "-")
        return "\(name) \(formatter.string(from: date))"
    }

    /// Writes the images to `folder` as `name 1.png`, `name 2.png`, never over an existing file.
    static func write(_ images: [RevisionReport.Image], named name: String, to folder: URL) throws -> [URL] {
        try images.enumerated().map { index, image in
            let base = "\(name) \(index + 1)"
            var url = folder.appendingPathComponent("\(base).\(fileExtension(image))")
            var copy = 2
            while FileManager.default.fileExists(atPath: url.path) {
                url = folder.appendingPathComponent("\(base) (\(copy)).\(fileExtension(image))")
                copy += 1
            }
            try image.data.write(to: url, options: .withoutOverwriting)
            return url
        }
    }

    #if os(macOS)
    /// The general pasteboard, one item per image, and the system's save panel
    /// (a folder panel for several images).
    public static var system: LocalDelivery { LocalDelivery(copy: copyToPasteboard, save: askAndSave) }

    private static func copyToPasteboard(_ images: [RevisionReport.Image]) -> Bool {
        let items = images.map { image in
            let item = NSPasteboardItem()
            item.setData(image.data, forType: image.mimeType == "image/jpeg" ? NSPasteboard.PasteboardType(UTType.jpeg.identifier) : .png)
            return item
        }
        NSPasteboard.general.clearContents()
        return NSPasteboard.general.writeObjects(items)
    }

    private static func askAndSave(_ images: [RevisionReport.Image], name: String) async throws -> [URL]? {
        guard let first = images.first else { return [] }
        let window = NSApp.windows.first { $0.identifier == Revision.windowIdentifier && $0.isVisible }
        func run(_ panel: NSSavePanel) async -> Bool {
            if let window { return await panel.beginSheetModal(for: window) == .OK }
            return await panel.begin() == .OK
        }
        if images.count == 1 {
            let panel = NSSavePanel()
            panel.allowedContentTypes = [first.mimeType == "image/jpeg" ? .jpeg : .png]
            panel.nameFieldStringValue = "\(name).\(fileExtension(first))"
            guard await run(panel), let url = panel.url else { return nil }
            try first.data.write(to: url, options: .atomic)
            return [url]
        }
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.prompt = "Save"
        panel.message = "Choose a folder for the \(images.count) images."
        guard await run(panel), let folder = panel.url else { return nil }
        return try write(images, named: name, to: folder)
    }
    #else
    /// The general pasteboard, one item per image. The send step offers no file on iOS.
    public static var system: LocalDelivery {
        LocalDelivery(
            copy: { images in
                UIPasteboard.general.items = images.map { [$0.mimeType == "image/jpeg" ? "public.jpeg" : "public.png": $0.data] }
                return true
            },
            save: { _, _ in nil }
        )
    }
    #endif
}

/// The finished step after a local destination.
struct LocalResult: Equatable {
    var title: String
    var detail: String

    static func copied(_ count: Int) -> LocalResult {
        LocalResult(title: "Copied.", detail: count == 1 ? "The image is on the clipboard." : "\(count) images are on the clipboard.")
    }

    static func saved(_ urls: [URL]) -> LocalResult {
        if urls.count == 1 { return LocalResult(title: "Saved.", detail: urls[0].lastPathComponent) }
        return LocalResult(title: "Saved.", detail: "\(urls.count) images are in \(urls.first?.deletingLastPathComponent().lastPathComponent ?? "the folder").")
    }
}

extension Revision {
    /// The next report's app and destination choices. Nil, the default, leaves
    /// both rows out of the send step. Set it with `Revision.submit`, once per
    /// report: it is kept while more screenshots are added.
    public static var options: RevisionReportOptions?
}

/// The two rows, and a page address when the app is a browser.
struct RevisionOptionsView: View {
    @Bindable var options: RevisionReportOptions

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            row("App") {
                Picker("App", selection: Binding(get: { options.app?.id }, set: { options.choose(app: $0) })) {
                    Text("None").tag(String?.none)
                    if let detected = options.detected {
                        Divider()
                        Text(detected.title).tag(String?.some(detected.id))
                    }
                    let others = options.apps.filter { $0.id != options.detected?.id }
                    if !others.isEmpty {
                        Divider()
                        ForEach(others) { Text($0.title).tag(String?.some($0.id)) }
                    }
                }
            }
            if options.app?.isBrowser == true {
                Divider().padding(.leading, 14)
                TextField("Page address (optional)", text: $options.pageAddress)
                    .textFieldStyle(.plain)
                    .autocorrectionDisabled()
                    .onSubmit { options.resolvePage() }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                if let question = options.pageQuestion, options.app?.id == options.detected?.id {
                    pageQuestion(question)
                } else if options.pageAddress.isEmpty, options.app?.id == options.detected?.id, let hint = options.pageHint {
                    note(hint)
                }
                if !options.pageAddress.isEmpty, options.pageURL == nil, options.sentPage == nil {
                    Text("This isn't a web address, so it won't be sent.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .padding(.horizontal, 14)
                        .padding(.bottom, 10)
                }
            }
            Divider().padding(.leading, 14)
            row("Destination") {
                if options.loading { ProgressView().controlSize(.small) }
                Picker("Destination", selection: Binding(get: { options.destination?.primary }, set: { if let choice = $0 { options.choose(destination: choice) } })) {
                    if options.destination == nil { Text("Choose…").tag(ReportDestination?.none) }
                    ForEach(options.agentChoices, id: \.self) { Text(options.title($0)).tag(ReportDestination?.some($0)) }
                    if !options.agentChoices.isEmpty { Divider() }
                    ForEach(options.relayChoices, id: \.self) { Text(options.title($0)).tag(ReportDestination?.some($0)) }
                    if !options.relayChoices.isEmpty { Divider() }
                    ForEach(RevisionReportOptions.localDestinations, id: \.self) { Text($0.title).tag(ReportDestination?.some($0)) }
                }
            }
            if let agentNote = options.agentNote { note(agentNote) }
            if let also = options.alsoTitle {
                Divider().padding(.leading, 14)
                Toggle("Also send to \(also)", isOn: Binding(get: { options.also }, set: { options.setAlso($0) }))
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
            }
            if let problem = options.problem {
                HStack {
                    Text(problem).foregroundStyle(.secondary)
                    Spacer()
                    Button("Try again") { options.retry() }
                }
                .font(.footnote)
                .padding(.horizontal, 14)
                .padding(.bottom, 10)
            }
        }
        .background(RoundedRectangle(cornerRadius: 12).fill(Color.revisionCellBackground))
    }

    func note(_ text: String) -> some View {
        Text(text)
            .font(.footnote)
            .foregroundStyle(.secondary)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 14)
            .padding(.bottom, 10)
    }

    /// The person may have clicked the extension in another window.
    func pageQuestion(_ page: PageContext) -> some View {
        HStack(alignment: .top, spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text("Is this the page?")
                Text([page.context.page?.title, page.url].compactMap { $0 }.joined(separator: "\n"))
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .lineLimit(3)
            }
            Spacer(minLength: 12)
            Button("No") { options.answerPageQuestion(false) }
            Button("Yes") { options.answerPageQuestion(true) }
        }
        .padding(.horizontal, 14)
        .padding(.bottom, 10)
    }

    func row(_ title: String, @ViewBuilder control: () -> some View) -> some View {
        HStack(spacing: 8) {
            Text(title)
            Spacer(minLength: 12)
            control()
                .labelsHidden()
                .pickerStyle(.menu)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
    }
}
#endif
