#if os(iOS) || os(macOS)
import SwiftUI
#if os(macOS)
import AppKit
import UniformTypeIdentifiers
#else
import UIKit
#endif

/// The App and Destination rows of the send step. An app that captures other
/// apps sets `Feedback.options` for each report, together with
/// `Feedback.submit`. Without it the sheet has neither row.
///
/// The two choices are independent: an app may suggest a destination, but
/// never replaces one the person picked.
@MainActor @Observable
public final class FeedbackReportOptions {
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

    /// Lists and resolves products. Its own `product` is not used.
    @ObservationIgnored public var relay: FeedbackRelay
    @ObservationIgnored let local: LocalDelivery
    /// The destination last used for an app, or for no app.
    @ObservationIgnored let remembered: (ReportedApp?) -> ReportDestination?
    /// Called after a report was sent, copied or saved.
    @ObservationIgnored let onDelivered: (ReportedApp?, ReportDestination) -> Void

    /// The relay refused the token while listing products.
    @ObservationIgnored var onInvalidToken: () -> Void = {}
    @ObservationIgnored private var token: String?
    /// `products` is the relay's answer, not the empty list from before it.
    @ObservationIgnored private var listed = false
    @ObservationIgnored private var addresses: [String: String] = [:]
    @ObservationIgnored private(set) var listing: Task<Void, Never>?
    @ObservationIgnored private(set) var resolving: Task<Void, Never>?

    public init(
        relay: FeedbackRelay,
        detected: ReportedApp?,
        others: [ReportedApp] = [],
        local: LocalDelivery = .system,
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

    // MARK: Destination

    public func choose(destination: ReportDestination) {
        resolving?.cancel()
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

    /// The relay's choices. One remembered from before is listed even while the relay's list is not here.
    var relayChoices: [ReportDestination] {
        let listed = products.flatMap(\.choices)
        guard let destination, !destination.isLocal, !listed.contains(destination) else { return listed }
        return [destination] + listed
    }

    /// How a choice reads in the menu: a product with several destinations says that it means all of them.
    func title(_ choice: ReportDestination) -> String {
        if case .relay(let product, nil) = choice, let summary = products.first(where: { $0.name == product }), summary.choices.count > 1 {
            return "\(product): all destinations"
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
            return
        }
        loading = true
        listing = Task {
            do throws(FeedbackError) {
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
        if destination == nil { suggest() }
    }

    func retry() { refresh(token: token) }

    /// A remembered product or adapter the relay no longer lists would be
    /// refused, so it is cleared. An adapter is not widened to all of the
    /// product's destinations: the person chooses again.
    private func dropUnlisted() {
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
        guard destination == nil, let app, !app.isBrowser, let bundleId = app.bundleId else { return }
        resolve(bundleId: bundleId)
    }

    /// Suggests the product set up for the page address's origin.
    func resolvePage() {
        guard !destinationPicked, let url = pageURL, let scheme = url.scheme, let host = url.host else { return }
        resolve(origin: "\(scheme)://\(host)\(url.port.map { ":\($0)" } ?? "")")
    }

    private func resolve(bundleId: String? = nil, origin: String? = nil) {
        resolving?.cancel()
        guard let token else { return }
        resolving = Task {
            guard let matches = try? await relay.resolveProducts(bundleId: bundleId, origin: origin, token: token),
                  !Task.isCancelled, !destinationPicked, matches.count == 1 else { return }
            destination = .relay(product: matches[0].name)
        }
    }
}

/// What a local destination does with the finished images.
@MainActor
public struct LocalDelivery {
    /// Puts every image on the pasteboard; false when it refused them.
    public var copy: @MainActor ([FeedbackReport.Image]) -> Bool
    /// Saves every image, asking where, under a suggested name without an
    /// extension. Nil when the person cancelled.
    public var save: @MainActor ([FeedbackReport.Image], String) async throws -> [URL]?

    public init(copy: @escaping @MainActor ([FeedbackReport.Image]) -> Bool, save: @escaping @MainActor ([FeedbackReport.Image], String) async throws -> [URL]?) {
        self.copy = copy
        self.save = save
    }

    static func fileExtension(_ image: FeedbackReport.Image) -> String { image.mimeType == "image/jpeg" ? "jpg" : "png" }

    /// Such as `Notes Example 2026-12-24 at 13.52.10`.
    static func suggestedName(app: String?, date: Date) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd 'at' HH.mm.ss"
        let name = (app ?? "Capture").components(separatedBy: CharacterSet(charactersIn: "/:\\").union(.controlCharacters)).joined(separator: "-")
        return "\(name) \(formatter.string(from: date))"
    }

    /// Writes the images to `folder` as `name 1.png`, `name 2.png`, never over an existing file.
    static func write(_ images: [FeedbackReport.Image], named name: String, to folder: URL) throws -> [URL] {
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

    private static func copyToPasteboard(_ images: [FeedbackReport.Image]) -> Bool {
        let items = images.map { image in
            let item = NSPasteboardItem()
            item.setData(image.data, forType: image.mimeType == "image/jpeg" ? NSPasteboard.PasteboardType(UTType.jpeg.identifier) : .png)
            return item
        }
        NSPasteboard.general.clearContents()
        return NSPasteboard.general.writeObjects(items)
    }

    private static func askAndSave(_ images: [FeedbackReport.Image], name: String) async throws -> [URL]? {
        guard let first = images.first else { return [] }
        let window = NSApp.windows.first { $0.identifier == Feedback.windowIdentifier && $0.isVisible }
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

extension Feedback {
    /// The next report's app and destination choices. Nil, the default, leaves
    /// both rows out of the send step. Set it with `Feedback.submit`, once per
    /// report: it is kept while more screenshots are added.
    public static var options: FeedbackReportOptions?
}

/// The two rows, and a page address when the app is a browser.
struct FeedbackOptionsView: View {
    @Bindable var options: FeedbackReportOptions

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
                if !options.pageAddress.isEmpty, options.pageURL == nil {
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
                Picker("Destination", selection: Binding(get: { options.destination }, set: { if let choice = $0 { options.choose(destination: choice) } })) {
                    if options.destination == nil { Text("Choose…").tag(ReportDestination?.none) }
                    ForEach(options.relayChoices, id: \.self) { Text(options.title($0)).tag(ReportDestination?.some($0)) }
                    if !options.relayChoices.isEmpty { Divider() }
                    ForEach(FeedbackReportOptions.localDestinations, id: \.self) { Text($0.title).tag(ReportDestination?.some($0)) }
                }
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
        .background(RoundedRectangle(cornerRadius: 12).fill(Color.feedbackCellBackground))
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
