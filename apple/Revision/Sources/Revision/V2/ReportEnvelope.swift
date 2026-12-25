import Foundation

/// A version 2 report envelope, as `schema/report.v2.schema.json` describes it.
///
/// Every field the schema has a place for is a property here; optional ones
/// are left out of the JSON when nil. `encoded()` writes sorted keys and
/// whole-second UTC dates, so the same inputs always give the same bytes.
public struct ReportEnvelope: Codable, Equatable, Sendable {
    public static let schemaName = "feedback.report/2"

    public enum Kind: String, Codable, Sendable { case bug, idea, question, praise, other }

    public struct Client: Codable, Equatable, Sendable {
        public enum Kind: String, Codable, Sendable { case widget, sdk, `extension`, system, api, agent }
        public var name: String
        public var version: String
        public var kind: Kind
        public init(name: String, version: String, kind: Kind) {
            self.name = name
            self.version = version
            self.kind = kind
        }
    }

    public struct Reporter: Codable, Equatable, Sendable {
        public enum Notify: String, Codable, Sendable { case none, status, github }
        public var name: String?
        public var notify: Notify?
        public init(name: String? = nil, notify: Notify? = nil) {
            self.name = name
            self.notify = notify
        }
    }

    public struct Routing: Codable, Equatable, Sendable {
        public var assign: Bool?
        public var labels: [String]?
        /// One of the product's configured adapters, such as `github`. Nil sends to all of them.
        public var destination: String?
        public init(assign: Bool? = nil, labels: [String]? = nil, destination: String? = nil) {
            self.assign = assign
            self.labels = labels
            self.destination = destination
        }
    }

    public struct Size: Codable, Equatable, Sendable {
        public var width: Double
        public var height: Double
        public var scale: Double?
        public init(width: Double, height: Double, scale: Double? = nil) {
            self.width = width
            self.height = height
            self.scale = scale
        }
    }

    public struct Attachment: Codable, Equatable, Sendable {
        public enum Kind: String, Codable, Sendable { case screenshot, image, video, audio, log, har, hierarchy, file }
        public enum Markup: String, Codable, Sendable { case none, burned }
        /// Also the name of the multipart part that carries the bytes, such as `shot-1`.
        public var id: String
        public var type: Kind
        public var mediaType: String
        public var bytes: Int?
        public var sha256: String?
        public var size: Size?
        public var route: String?
        public var capturedAt: Date?
        public var label: String?
        public var markup: Markup?

        public init(id: String, type: Kind, mediaType: String, bytes: Int? = nil, sha256: String? = nil, size: Size? = nil, route: String? = nil, capturedAt: Date? = nil, label: String? = nil, markup: Markup? = nil) {
            self.id = id
            self.type = type
            self.mediaType = mediaType
            self.bytes = bytes
            self.sha256 = sha256
            self.size = size
            self.route = route
            self.capturedAt = capturedAt
            self.label = label
            self.markup = markup
        }
    }

    public struct Target: Codable, Equatable, Sendable {
        public struct Rect: Codable, Equatable, Sendable {
            public var x: Double, y: Double, w: Double, h: Double
            public init(x: Double, y: Double, w: Double, h: Double) {
                self.x = x; self.y = y; self.w = w; self.h = h
            }
        }
        public var selector: String?
        public var path: String?
        public var role: String?
        public var name: String?
        public var identifier: String?
        public var text: String?
        public var component: String?
        public var source: String?
        public var rect: Rect?
        public init(selector: String? = nil, path: String? = nil, role: String? = nil, name: String? = nil, identifier: String? = nil, text: String? = nil, component: String? = nil, source: String? = nil, rect: Rect? = nil) {
            self.selector = selector; self.path = path; self.role = role; self.name = name
            self.identifier = identifier; self.text = text; self.component = component; self.source = source; self.rect = rect
        }
    }

    /// A numbered comment on one attachment. Coordinates are fractions of the image, four places.
    public struct Annotation: Codable, Equatable, Sendable {
        public var attachment: String
        public var x: Double
        public var y: Double
        public var w: Double?
        public var h: Double?
        public var text: String?
        public var target: Target?
        public init(attachment: String, x: Double, y: Double, w: Double? = nil, h: Double? = nil, text: String? = nil, target: Target? = nil) {
            self.attachment = attachment
            self.x = x; self.y = y; self.w = w; self.h = h
            self.text = text
            self.target = target
        }
    }

    public struct Context: Codable, Equatable, Sendable {
        public struct App: Codable, Equatable, Sendable {
            public enum Channel: String, Codable, Sendable { case dev, preview, beta, production }
            public var id: String?
            public var version: String?
            public var build: String?
            public var sha: String?
            public var branch: String?
            public var channel: Channel?
            public var iteration: String?
            public var previewUrl: String?
            public init(id: String? = nil, version: String? = nil, build: String? = nil, sha: String? = nil, branch: String? = nil, channel: Channel? = nil, iteration: String? = nil, previewUrl: String? = nil) {
                self.id = id; self.version = version; self.build = build; self.sha = sha
                self.branch = branch; self.channel = channel; self.iteration = iteration; self.previewUrl = previewUrl
            }
        }

        public struct Surface: Codable, Equatable, Sendable {
            public enum Kind: String, Codable, Sendable { case app, web, system }
            public var kind: Kind
            public var origin: String?
            public var bundleId: String?
            public var package: String?
            public var appName: String?
            public var windowTitle: String?
            public init(kind: Kind, origin: String? = nil, bundleId: String? = nil, package: String? = nil, appName: String? = nil, windowTitle: String? = nil) {
                self.kind = kind; self.origin = origin; self.bundleId = bundleId
                self.package = package; self.appName = appName; self.windowTitle = windowTitle
            }
        }

        public struct Page: Codable, Equatable, Sendable {
            public var url: String?
            public var route: String?
            public var title: String?
            public var viewport: Size?
            public init(url: String? = nil, route: String? = nil, title: String? = nil, viewport: Size? = nil) {
                self.url = url; self.route = route; self.title = title; self.viewport = viewport
            }
        }

        public struct Device: Codable, Equatable, Sendable {
            public enum Platform: String, Codable, Sendable { case ios, android, macos, windows, linux, web, other }
            public enum Appearance: String, Codable, Sendable { case light, dark }
            public var platform: Platform?
            public var osVersion: String?
            public var model: String?
            public var userAgent: String?
            public var locale: String?
            public var timezone: String?
            public var screen: Size?
            public var appearance: Appearance?
            public init(platform: Platform? = nil, osVersion: String? = nil, model: String? = nil, userAgent: String? = nil, locale: String? = nil, timezone: String? = nil, screen: Size? = nil, appearance: Appearance? = nil) {
                self.platform = platform; self.osVersion = osVersion; self.model = model; self.userAgent = userAgent
                self.locale = locale; self.timezone = timezone; self.screen = screen; self.appearance = appearance
            }
        }

        public struct Session: Codable, Equatable, Sendable {
            public var uptime: Double?
            public init(uptime: Double? = nil) { self.uptime = uptime }
        }

        /// A `context.custom` value: a string, number or boolean.
        public enum Scalar: Codable, Equatable, Sendable {
            case string(String), number(Double), bool(Bool)
            public init(from decoder: Decoder) throws {
                let c = try decoder.singleValueContainer()
                if let b = try? c.decode(Bool.self) { self = .bool(b) }
                else if let n = try? c.decode(Double.self) { self = .number(n) }
                else { self = .string(try c.decode(String.self)) }
            }
            public func encode(to encoder: Encoder) throws {
                var c = encoder.singleValueContainer()
                switch self {
                case .string(let s): try c.encode(s)
                case .number(let n): try c.encode(n)
                case .bool(let b): try c.encode(b)
                }
            }
        }

        /// Facts about this computer. Only the local relay gets them: `RevisionRelay` leaves them out.
        public struct Local: Codable, Equatable, Sendable {
            public var root: String?
            public var signal: String?
            /// The local relay's instance.
            public var relay: String?
            public init(root: String? = nil, signal: String? = nil, relay: String? = nil) {
                self.root = root; self.signal = signal; self.relay = relay
            }
        }

        public var app: App?
        public var surface: Surface?
        public var page: Page?
        public var device: Device?
        public var session: Session?
        public var custom: [String: Scalar]?
        public var local: Local?

        enum CodingKeys: String, CodingKey {
            case app, surface, page, device, session, custom
            case local = "x-local"
        }

        public init(app: App? = nil, surface: Surface? = nil, page: Page? = nil, device: Device? = nil, session: Session? = nil, custom: [String: Scalar]? = nil, local: Local? = nil) {
            self.app = app; self.surface = surface; self.page = page
            self.device = device; self.session = session; self.custom = custom; self.local = local
        }
    }

    public var schema: String = ReportEnvelope.schemaName
    /// A lowercase UUID, generated once per report: the relay's idempotency key.
    public var id: String
    public var product: String
    public var createdAt: Date
    public var kind: Kind?
    public var message: String?
    public var client: Client
    public var reporter: Reporter?
    public var routing: Routing?
    public var attachments: [Attachment]?
    public var annotations: [Annotation]?
    public var context: Context?

    public init(id: String = UUID().uuidString.lowercased(), product: String, createdAt: Date = Date(), kind: Kind? = nil, message: String? = nil, client: Client, reporter: Reporter? = nil, routing: Routing? = nil, attachments: [Attachment]? = nil, annotations: [Annotation]? = nil, context: Context? = nil) {
        self.id = id
        self.product = product
        self.createdAt = createdAt
        self.kind = kind
        self.message = message
        self.client = client
        self.reporter = reporter
        self.routing = routing
        self.attachments = attachments
        self.annotations = annotations
        self.context = context
    }
}

// MARK: - JSON

extension ReportEnvelope {
    /// Whole seconds in UTC with a `Z`, as the fixtures have them: `2026-12-19T18:20:05Z`.
    static func dateString(_ date: Date) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        formatter.timeZone = TimeZone(identifier: "UTC")
        return formatter.string(from: date)
    }

    public static var encoder: JSONEncoder {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        encoder.dateEncodingStrategy = .custom { date, encoder in
            var c = encoder.singleValueContainer()
            try c.encode(dateString(date))
        }
        return encoder
    }

    public static var decoder: JSONDecoder {
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .custom { decoder in
            let c = try decoder.singleValueContainer()
            let text = try c.decode(String.self)
            let formatter = ISO8601DateFormatter()
            formatter.formatOptions = [.withInternetDateTime]
            if let date = formatter.date(from: text) { return date }
            formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            if let date = formatter.date(from: text) { return date }
            throw DecodingError.dataCorruptedError(in: c, debugDescription: "Not an RFC 3339 date: \(text)")
        }
        return decoder
    }

    /// The envelope as JSON with sorted keys.
    public func encoded() throws -> Data {
        try Self.encoder.encode(self)
    }

    /// Fractions of the image, rounded to four places, as version 1 pins are.
    public static func fraction(_ value: Double) -> Double {
        (min(1, max(0, value)) * 10_000).rounded() / 10_000
    }
}
