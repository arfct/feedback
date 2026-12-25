import Foundation

/// Bytes that travel beside the envelope as one multipart part, named by the attachment's id.
public struct ReportPart: Sendable, Equatable {
    public var id: String
    public var mediaType: String
    public var data: Data
    public init(id: String, mediaType: String, data: Data) {
        self.id = id
        self.mediaType = mediaType
        self.data = data
    }

    var filename: String {
        switch mediaType {
        case "image/png": "\(id).png"
        case "image/jpeg": "\(id).jpg"
        case "application/json": "\(id).json"
        default: id
        }
    }
}

extension ReportEnvelope {
    /// One screenshot of a report, as the sheet encoded it (markup burned in).
    public struct Screenshot: Sendable, Equatable {
        public var data: Data
        /// `image/png` or `image/jpeg`.
        public var mediaType: String
        /// Size in pixels.
        public var pixelWidth: Int
        public var pixelHeight: Int
        /// Pixels per point of the display it was captured on.
        public var scale: Double?
        public var capturedAt: Date?
        public var route: String?

        public init(data: Data, mediaType: String, pixelWidth: Int, pixelHeight: Int, scale: Double? = nil, capturedAt: Date? = nil, route: String? = nil) {
            self.data = data
            self.mediaType = mediaType
            self.pixelWidth = pixelWidth
            self.pixelHeight = pixelHeight
            self.scale = scale
            self.capturedAt = capturedAt
            self.route = route
        }
    }

    /// Builds an envelope and its parts from what the sheet collected.
    ///
    /// Screenshots become `shot-1` to `shot-5` with `markup: burned`. Each
    /// comment becomes an annotation on the screenshot its `image` names, its
    /// coordinates rounded to four places. The message is trimmed and left out
    /// when empty. The limits are the relay's: 5 screenshots, 20 comments,
    /// 3000 characters of comment text, 5000 of message.
    public static func build(
        id: String = UUID().uuidString.lowercased(),
        product: String,
        createdAt: Date = Date(),
        kind: Kind? = nil,
        message: String,
        client: Client,
        screenshots: [Screenshot],
        comments: [FeedbackComment] = [],
        context: Context? = nil,
        routing: Routing? = nil,
        reporter: Reporter? = nil
    ) throws(FeedbackError) -> (envelope: ReportEnvelope, parts: [ReportPart]) {
        let message = message.trimmingCharacters(in: .whitespacesAndNewlines)
        guard message.utf16.count <= FeedbackLimits.maxMessageCharacters else {
            throw .invalidReport("The message must be up to \(FeedbackLimits.maxMessageCharacters) characters.")
        }
        guard screenshots.count <= FeedbackLimits.maxScreenshots else {
            throw .invalidReport("Up to \(FeedbackLimits.maxScreenshots) screenshots per report.")
        }
        guard let comments = CommentRules.validate(comments) else {
            throw .invalidReport("Up to \(FeedbackLimits.maxComments) comments per report, \(FeedbackLimits.maxCommentCharacters) characters in total.")
        }
        guard !message.isEmpty || !comments.isEmpty || !screenshots.isEmpty else {
            throw .invalidReport("Write a message first.")
        }
        if comments.contains(where: { ($0.image ?? 0) >= screenshots.count }) {
            throw .invalidReport("The screenshot could not be saved. Retry to keep the comment locations.")
        }
        let limit = FeedbackLimits.imageBytes(screenshots: screenshots.count)
        if screenshots.contains(where: { $0.data.count > limit }) { throw .imageTooLarge }

        var attachments: [Attachment] = []
        var parts: [ReportPart] = []
        for (index, shot) in screenshots.enumerated() {
            let id = "shot-\(index + 1)"
            attachments.append(Attachment(
                id: id,
                type: .screenshot,
                mediaType: shot.mediaType,
                bytes: shot.data.count,
                size: Size(width: Double(shot.pixelWidth), height: Double(shot.pixelHeight), scale: shot.scale),
                route: shot.route,
                capturedAt: shot.capturedAt,
                markup: .burned
            ))
            parts.append(ReportPart(id: id, mediaType: shot.mediaType, data: shot.data))
        }
        let annotations = comments.map { comment in
            Annotation(
                attachment: "shot-\((comment.image ?? 0) + 1)",
                x: fraction(comment.x),
                y: fraction(comment.y),
                w: comment.w.map(fraction),
                h: comment.h.map(fraction),
                text: comment.text.isEmpty ? nil : comment.text
            )
        }
        let envelope = ReportEnvelope(
            id: id,
            product: product,
            createdAt: createdAt,
            kind: kind,
            message: message.isEmpty ? nil : message,
            client: client,
            reporter: reporter,
            routing: routing,
            attachments: attachments.isEmpty ? nil : attachments,
            annotations: annotations.isEmpty ? nil : annotations,
            context: context
        )
        return (envelope, parts)
    }

    /// The `multipart/form-data` body of `POST /v2/reports`: a `report` part
    /// (`application/json`, the envelope), then one part per attachment, named by its id.
    public func form(parts: [ReportPart], boundary: String = "RevisionKit-\(UUID().uuidString)") throws(FeedbackError) -> MultipartForm {
        let listed = Set((attachments ?? []).map(\.id))
        let given = Set(parts.map(\.id))
        guard listed == given else {
            throw .invalidReport("Every attachment needs its bytes, and every part an attachment entry.")
        }
        let json: Data
        do { json = try encoded() } catch { throw .invalidReport("The report could not be encoded.") }
        var form = MultipartForm(boundary: boundary)
        form.add("report", contentType: "application/json", data: json)
        for part in parts {
            form.add(part.id, filename: part.filename, contentType: part.mediaType, data: part.data)
        }
        return form
    }
}

/// What `POST /v2/reports` answers: 201, or 200 on a replay of the same id.
public struct ReportReceipt: Codable, Equatable, Sendable {
    public struct Delivery: Codable, Equatable, Sendable {
        public var adapter: String
        public var state: String
        public var url: String?
        public init(adapter: String, state: String, url: String? = nil) {
            self.adapter = adapter
            self.state = state
            self.url = url
        }
    }

    public var id: String
    public var number: Int?
    public var status: String?
    public var statusUrl: String?
    public var deliveries: [Delivery]?
    public var replayed: Bool?

    public init(id: String, number: Int? = nil, status: String? = nil, statusUrl: String? = nil, deliveries: [Delivery]? = nil, replayed: Bool? = nil) {
        self.id = id
        self.number = number
        self.status = status
        self.statusUrl = statusUrl
        self.deliveries = deliveries
        self.replayed = replayed
    }

    /// The primary destination's link, such as the GitHub issue, once delivered.
    public var primaryURL: String? { deliveries?.first(where: { $0.state == "delivered" && $0.url != nil })?.url }

    /// The same receipt in the shape the sheet's sent step shows.
    public var sheetReceipt: FeedbackReceipt {
        let adapter = deliveries?.first?.adapter ?? "inbox"
        return FeedbackReceipt(issue: primaryURL, entry: primaryURL == nil ? id : nil, number: number ?? 0, as: primaryURL == nil ? "inbox" : adapter)
    }
}

/// One product from `GET /v2/products`.
public struct ProductSummary: Codable, Equatable, Sendable, Identifiable {
    public var name: String
    public var repo: String?
    public var canPush: Bool?
    /// The product's adapter names, in order. Empty from a relay that doesn't list them.
    public var destinations: [String]
    public var id: String { name }
    public init(name: String, repo: String? = nil, canPush: Bool? = nil, destinations: [String] = []) {
        self.name = name
        self.repo = repo
        self.canPush = canPush
        self.destinations = destinations
    }

    enum CodingKeys: String, CodingKey { case name, product, repo, canPush, destinations }

    public init(from decoder: Decoder) throws {
        if let single = try? decoder.singleValueContainer(), let name = try? single.decode(String.self) {
            self.init(name: name)
            return
        }
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let name = try c.decodeIfPresent(String.self, forKey: .name) ?? c.decode(String.self, forKey: .product)
        self.init(name: name, repo: try c.decodeIfPresent(String.self, forKey: .repo), canPush: try c.decodeIfPresent(Bool.self, forKey: .canPush), destinations: try c.decodeIfPresent([String].self, forKey: .destinations) ?? [])
    }

    public func encode(to encoder: Encoder) throws {
        var c = encoder.container(keyedBy: CodingKeys.self)
        try c.encode(name, forKey: .name)
        try c.encodeIfPresent(repo, forKey: .repo)
        try c.encodeIfPresent(canPush, forKey: .canPush)
        if !destinations.isEmpty { try c.encode(destinations, forKey: .destinations) }
    }

    /// `{ "products": [...] }` or a bare array; each item a name or an object with `name` or `product`.
    static func list(from data: Data) -> [ProductSummary]? {
        struct Wrapped: Decodable { var products: [ProductSummary] }
        if let wrapped = try? JSONDecoder().decode(Wrapped.self, from: data) { return wrapped.products }
        return try? JSONDecoder().decode([ProductSummary].self, from: data)
    }
}
