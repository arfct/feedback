import CryptoKit
import Foundation

/// The parts of the local relay's protocol (docs/protocols/local-agent.md) that need no
/// file and no connection. The Mac app reads the relay's files and talks to it.

/// Shows that whoever answers on the relay's port knows the client's token.
public enum LocalRelayProof {
    /// HMAC-SHA256 over the instance, the port the client connected to and its nonce.
    /// The key is the SHA-256 of `proof:` and the whole token.
    public static func make(token: String, instance: String, port: Int, nonce: String) -> String {
        let key = SymmetricKey(data: SHA256.hash(data: Data("proof:\(token)".utf8)))
        return HMAC<SHA256>.authenticationCode(for: Data("\(instance)\n\(port)\n\(nonce)".utf8), using: key)
            .map { String(format: "%02x", $0) }.joined()
    }
}

/// A folder on this computer that a local agent works in, as the local relay
/// lists it (`id`) or detects it (`product`, with evidence).
public struct LocalProject: Decodable, Equatable, Sendable, Identifiable {
    public struct Evidence: Codable, Equatable, Sendable {
        public var signal: String
        public var detail: String?
        public init(signal: String, detail: String? = nil) {
            self.signal = signal
            self.detail = detail
        }
    }

    /// The name reports to it carry in `product`.
    public var id: String
    public var root: String
    public var repo: String?
    /// The hosted product the folder belongs to, when its registration names one.
    public var product: String?
    /// How many agents are waiting for its reports.
    public var listening: Int
    public var evidence: [Evidence]

    public init(id: String, root: String, repo: String? = nil, product: String? = nil, listening: Int = 0, evidence: [Evidence] = []) {
        self.id = id
        self.root = root
        self.repo = repo
        self.product = product
        self.listening = listening
        self.evidence = evidence
    }

    enum CodingKeys: String, CodingKey { case id, root, repo, product, listening, evidence }

    public init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        product = try c.decodeIfPresent(String.self, forKey: .product)
        id = try c.decodeIfPresent(String.self, forKey: .id) ?? c.decode(String.self, forKey: .product)
        root = try c.decode(String.self, forKey: .root)
        repo = try c.decodeIfPresent(String.self, forKey: .repo)
        listening = try c.decodeIfPresent(Int.self, forKey: .listening) ?? 0
        evidence = try c.decodeIfPresent([Evidence].self, forKey: .evidence) ?? []
    }

    /// The signals that may select a project, strongest first. A page's own claim is not one.
    static let signals = ["port", "build-path", "origin", "bundle"]

    var strength: Int? { evidence.compactMap { Self.signals.firstIndex(of: $0.signal) }.min() }

    /// The one project with the strongest evidence; nil when several share it.
    static func strongest(_ projects: [LocalProject]) -> LocalProject? {
        guard let best = projects.compactMap(\.strength).min() else { return nil }
        let matches = projects.filter { $0.strength == best }
        return matches.count == 1 ? matches[0] : nil
    }

    func isLinked(to summary: ProductSummary) -> Bool {
        product == summary.name || (repo != nil && repo?.lowercased() == summary.repo?.lowercased())
    }
}

/// How the send step asks for local projects. The Mac app supplies it.
@MainActor
public struct LocalAgents {
    public struct Found: Sendable {
        /// Every registered project.
        public var projects: [LocalProject]
        /// The projects the capture may be of, with evidence.
        public var detected: [LocalProject]
        public init(projects: [LocalProject], detected: [LocalProject] = []) {
            self.projects = projects
            self.detected = detected
        }
    }

    /// Takes the captured app and the page's origin. Nil when no relay is running.
    public var find: @MainActor (ReportedApp?, String?) async -> Found?
    /// What starts the relay, shown when it isn't running.
    public var startCommand: String

    public init(startCommand: String, find: @escaping @MainActor (ReportedApp?, String?) async -> Found?) {
        self.startCommand = startCommand
        self.find = find
    }
}

/// What the browser extension answers when asked for a page's context.
public struct PageContext: Codable, Equatable, Sendable {
    public var context: ReportEnvelope.Context
    /// The element under each pin, in order. Nil where none was found.
    public var targets: [ReportEnvelope.Target?]?

    public init(context: ReportEnvelope.Context, targets: [ReportEnvelope.Target?]? = nil) {
        self.context = context
        self.targets = targets
    }

    public var url: String? { context.page?.url }

    /// Whether the page's title is part of the captured window's. A page without a title doesn't match.
    public func matches(windowTitle: String?) -> Bool {
        guard let title = context.page?.title?.trimmingCharacters(in: .whitespacesAndNewlines), !title.isEmpty, let windowTitle else { return false }
        return windowTitle.localizedCaseInsensitiveContains(title)
    }
}

extension ReportEnvelope {
    /// Fills the page, the web surface and each pin's target. The browser's bundle id, name and window title stay.
    public mutating func fill(from page: PageContext) {
        var context = context ?? Context()
        var surface = context.surface ?? Context.Surface(kind: .web)
        surface.kind = .web
        surface.origin = page.context.surface?.origin
        context.surface = surface
        context.page = page.context.page
        if let app = page.context.app { context.app = app }
        self.context = context
        // The targets answer the pins that were sent, so another number of them can't be matched up.
        guard let targets = page.targets, let count = annotations?.count, count == targets.count else { return }
        for (index, target) in targets.enumerated() { annotations?[index].target = target }
    }

    /// The same report for a hosted product: the same id, without what is only true on this computer.
    public func hosted(_ hosted: HostedProduct) -> ReportEnvelope {
        var copy = withoutLocal
        copy.product = hosted.product
        copy.routing = hosted.adapter.map { Routing(destination: $0) }
        return copy
    }

    var withoutLocal: ReportEnvelope {
        var copy = self
        copy.context?.local = nil
        return copy
    }
}
