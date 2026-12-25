import Foundation

/// Where a report goes: a relay product, or somewhere on this device.
public enum ReportDestination: Codable, Hashable, Sendable {
    /// A product on the relay. `adapter` is one of its configured destinations,
    /// such as `github`; nil sends to all of them.
    case relay(product: String, adapter: String? = nil)
    /// The images, drawings included, on the pasteboard. No relay request.
    case copyImage
    /// The images, drawings included, in files. No relay request.
    case saveFile

    public var isLocal: Bool {
        if case .relay = self { false } else { true }
    }

    public var product: String? {
        if case .relay(let product, _) = self { product } else { nil }
    }

    public var adapter: String? {
        if case .relay(_, let adapter) = self { adapter } else { nil }
    }

    /// `github` as GitHub; a name this version doesn't know is capitalized.
    public static func adapterName(_ adapter: String) -> String {
        switch adapter {
        case "github": "GitHub"
        case "inbox": "Relay inbox"
        default: adapter.prefix(1).uppercased() + adapter.dropFirst()
        }
    }

    /// Without the product's list of destinations, a product reads as its name alone.
    public var title: String {
        switch self {
        case .relay(let product, let adapter): adapter.map { "\(product): \(Self.adapterName($0))" } ?? product
        case .copyImage: "Copy image"
        case .saveFile: "Save to file…"
        }
    }
}

extension ProductSummary {
    /// The product alone and, when it has several destinations, each of them as its own choice.
    public var choices: [ReportDestination] {
        var seen = Set<String>()
        let adapters = destinations.filter { seen.insert($0).inserted }
        guard adapters.count > 1 else { return [.relay(product: name)] }
        return [.relay(product: name)] + adapters.map { .relay(product: name, adapter: $0) }
    }
}

/// An app a report can be about.
public struct ReportedApp: Equatable, Sendable, Identifiable {
    public var bundleId: String?
    public var name: String?
    public var version: String?
    public var build: String?
    /// The captured window's title. Only the app detected at capture has one.
    public var windowTitle: String?
    /// The send step offers a page address for a browser.
    public var isBrowser: Bool

    public var id: String { bundleId ?? name ?? "app" }
    public var title: String { name ?? bundleId ?? "App" }

    public init(bundleId: String?, name: String?, version: String? = nil, build: String? = nil, windowTitle: String? = nil, isBrowser: Bool = false) {
        self.bundleId = bundleId
        self.name = name
        self.version = version
        self.build = build
        self.windowTitle = windowTitle
        self.isBrowser = isBrowser
    }
}

extension ReportEnvelope.Context {
    /// The context of a capture of `app`. With no app the surface is `system`
    /// and nothing names an app, a window or a page.
    public static func captured(app: ReportedApp?, pageURL: URL? = nil, device: Device? = nil, custom: [String: Scalar]? = nil) -> Self {
        guard let app else { return Self(surface: Surface(kind: .system), device: device, custom: custom) }
        let known = app.bundleId != nil || app.version != nil || app.build != nil
        return Self(
            app: known ? App(id: app.bundleId, version: app.version, build: app.build) : nil,
            surface: Surface(kind: .app, bundleId: app.bundleId, appName: app.name, windowTitle: app.windowTitle.flatMap { $0.isEmpty ? nil : $0 }),
            page: pageURL.map { Page(url: $0.absoluteString) },
            device: device,
            custom: custom
        )
    }
}

/// Keeps a report's id across retries. The relay compares the whole envelope,
/// `createdAt` included, when it sees an id again, so a retry of the same
/// content resends the first attempt unchanged. Other content, such as another
/// app or destination, is a new report with its own id.
public struct ReportAttempts: Sendable {
    public typealias Report = (envelope: ReportEnvelope, parts: [ReportPart])
    private var sent: [Report] = []

    public init() {}

    /// The earlier attempt with `report`'s content, or `report` itself, kept for next time.
    public mutating func resolve(_ report: Report) -> Report {
        if let earlier = sent.first(where: { Self.content($0.envelope) == Self.content(report.envelope) && $0.parts == report.parts }) { return earlier }
        sent.append(report)
        return report
    }

    /// The envelope without what may differ between two attempts at one report.
    private static func content(_ envelope: ReportEnvelope) -> ReportEnvelope {
        var envelope = envelope
        envelope.id = ""
        envelope.createdAt = .distantPast
        envelope.context?.device = nil
        return envelope
    }
}
