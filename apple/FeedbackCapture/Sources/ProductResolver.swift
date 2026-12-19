import AppKit
import FeedbackKit
import SwiftUI

/// Which product a report goes to: `GET /v2/products/resolve?bundleId=`; one
/// match is used. None, several, or a browser in front: a picker, remembered
/// per bundle id. A pasted page URL fills `context.page.url` and resolves by origin.
@MainActor
final class ProductResolver {
    struct Choice: Equatable {
        var product: String
        var pageURL: URL?
    }

    let settings: CaptureSettings
    private var window: NSWindow?
    private var continuation: CheckedContinuation<Choice?, Never>?
    private var closeObserver: NSObjectProtocol?

    init(settings: CaptureSettings) {
        self.settings = settings
    }

    func choose(for app: CapturedApp?, relay: FeedbackRelay, token: String?) async -> Choice? {
        let bundleId = app?.bundleId
        let remembered = settings.rememberedProduct(for: bundleId)
        if !(app?.isBrowser ?? false) {
            if let token, let bundleId,
               let matches = try? await relay.resolveProducts(bundleId: bundleId, token: token), matches.count == 1 {
                log.info("product \(matches[0].name, privacy: .public) resolved for \(bundleId, privacy: .public)")
                return Choice(product: matches[0].name)
            }
            if let remembered {
                log.info("product \(remembered, privacy: .public) remembered for \(bundleId ?? "-", privacy: .public)")
                return Choice(product: remembered)
            }
        }
        var products: [ProductSummary] = []
        if let token { products = (try? await relay.products(token: token)) ?? [] }
        let model = ProductPickerModel(app: app, products: products, selected: remembered ?? products.first?.name ?? "", relay: relay, token: token)
        guard let choice = await present(model) else { return nil }
        if model.remember { settings.remember(product: choice.product, for: bundleId) }
        return choice
    }

    private func present(_ model: ProductPickerModel) async -> Choice? {
        await withCheckedContinuation { continuation in
            self.continuation = continuation
            model.finish = { [weak self] choice in self?.finish(choice) }
            let window = makeWindow("Choose a Product", size: CGSize(width: 440, height: 360)) { ProductPickerView(model: model) }
            closeObserver = NotificationCenter.default.addObserver(forName: NSWindow.willCloseNotification, object: window, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated { self?.finish(nil) }
            }
            self.window = window
            NSApp.activate()
            window.makeKeyAndOrderFront(nil)
        }
    }

    private func finish(_ choice: Choice?) {
        guard let continuation else { return }
        self.continuation = nil
        if let closeObserver { NotificationCenter.default.removeObserver(closeObserver) }
        closeObserver = nil
        window?.orderOut(nil)
        window = nil
        continuation.resume(returning: choice)
    }
}

@MainActor @Observable
final class ProductPickerModel {
    let app: CapturedApp?
    var products: [ProductSummary]
    var selected: String
    var pageURL = ""
    var remember = true
    var message: String?
    var finding = false
    let relay: FeedbackRelay?
    let token: String?
    var finish: (ProductResolver.Choice?) -> Void = { _ in }

    init(app: CapturedApp?, products: [ProductSummary], selected: String, relay: FeedbackRelay?, token: String?) {
        self.app = app
        self.products = products
        self.selected = selected
        self.relay = relay
        self.token = token
    }

    var parsedURL: URL? {
        let text = pageURL.trimmingCharacters(in: .whitespaces)
        guard !text.isEmpty, let url = URL(string: text.contains("://") ? text : "https://\(text)"), url.host != nil else { return nil }
        return url
    }

    var canContinue: Bool { !selected.trimmingCharacters(in: .whitespaces).isEmpty }

    /// `resolve?origin=` for the pasted page.
    func findByURL() async {
        guard let url = parsedURL, let relay, let token, let host = url.host, let scheme = url.scheme else {
            message = token == nil ? "Sign in to find the product for a page." : "Paste a page address, such as https://example.com/page."
            return
        }
        finding = true
        defer { finding = false }
        let origin = "\(scheme)://\(host)\(url.port.map { ":\($0)" } ?? "")"
        do {
            let matches = try await relay.resolveProducts(origin: origin, token: token)
            if let first = matches.first {
                selected = first.name
                for match in matches where !products.contains(where: { $0.name == match.name }) { products.append(match) }
                message = matches.count == 1 ? "\(first.name) is set up for \(origin)." : "\(matches.count) products are set up for \(origin)."
            } else {
                message = "No product is set up for \(origin)."
            }
        } catch {
            message = error.errorDescription
        }
    }

    func done() {
        finish(.init(product: selected.trimmingCharacters(in: .whitespaces), pageURL: parsedURL))
    }
}

struct ProductPickerView: View {
    @Bindable var model: ProductPickerModel

    var appLabel: String {
        guard let app = model.app else { return "this capture" }
        return app.name ?? app.bundleId ?? "this app"
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("Which product is this feedback for?")
                .font(.title3.weight(.semibold))
            if let app = model.app {
                Text(app.isBrowser
                    ? "\(appLabel) is a browser. Feedback Capture doesn't read its address; choose the product, or paste the page's address."
                    : "No product is set up for \(appLabel) (\(app.bundleId ?? "no bundle id")).")
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if !model.products.isEmpty {
                Picker("Product", selection: $model.selected) {
                    ForEach(model.products) { product in
                        Text(product.repo.map { "\(product.name) (\($0))" } ?? product.name).tag(product.name)
                    }
                }
            }
            TextField("Product name", text: $model.selected)
                .textFieldStyle(.roundedBorder)
            HStack {
                TextField("Page address (optional)", text: $model.pageURL)
                    .textFieldStyle(.roundedBorder)
                Button("Find") { Task { await model.findByURL() } }
                    .disabled(model.parsedURL == nil || model.finding)
            }
            if let message = model.message {
                Text(message).font(.callout).foregroundStyle(.secondary)
            }
            Toggle("Use this product for \(appLabel) next time", isOn: $model.remember)
            HStack {
                Spacer()
                Button("Cancel", role: .cancel) { model.finish(nil) }
                    .keyboardShortcut(.cancelAction)
                Button("Continue") { model.done() }
                    .keyboardShortcut(.defaultAction)
                    .disabled(!model.canContinue)
            }
        }
        .padding(22)
        .frame(width: 460)
    }
}
