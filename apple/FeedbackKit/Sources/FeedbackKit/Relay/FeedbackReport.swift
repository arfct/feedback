import Foundation

/// A report ready to send: what `POST /v1/reports` takes.
public struct FeedbackReport: Sendable, Equatable {
    public struct Image: Sendable, Equatable {
        public var data: Data
        /// `image/png` or `image/jpeg`.
        public var mimeType: String
        public init(data: Data, mimeType: String) {
            self.data = data
            self.mimeType = mimeType
        }
        var filename: String { mimeType == "image/png" ? "screenshot.png" : "screenshot.jpg" }
    }

    /// Where and when a screenshot was taken: one entry of the `shots` field.
    public struct Shot: Sendable, Equatable {
        /// `Feedback.route` when it was captured, such as `/settings`.
        public var route: String?
        public var capturedAt: Date?
        public init(route: String? = nil, capturedAt: Date? = nil) {
            self.route = route
            self.capturedAt = capturedAt
        }
    }

    public var message: String
    /// Each comment's `image` names its screenshot in `images`.
    public var comments: [FeedbackComment]
    /// Sends `review=1` with `pins`, as the web sheet does in pin mode or with any comment.
    public var review: Bool
    /// The screenshots, sent as one `image` field each, in order.
    public var images: [Image]
    /// One per image, sent as `shots`; empty sends no `shots` field.
    public var shots: [Shot]
    public var meta: FeedbackMeta
    /// Send and assign: sends `assign=1`, and the relay assigns the issue to the product's assignee.
    public var assign: Bool

    /// The first screenshot; setting it makes the report a one-screenshot report.
    public var image: Image? {
        get { images.first }
        set { images = newValue.map { [$0] } ?? [] }
    }

    public init(message: String, comments: [FeedbackComment] = [], review: Bool = false, image: Image? = nil, meta: FeedbackMeta = FeedbackMeta(), assign: Bool = false) {
        self.init(message: message, comments: comments, review: review, images: image.map { [$0] } ?? [], shots: [], meta: meta, assign: assign)
    }

    public init(message: String, comments: [FeedbackComment] = [], review: Bool = false, images: [Image], shots: [Shot] = [], meta: FeedbackMeta = FeedbackMeta(), assign: Bool = false) {
        self.message = message
        self.comments = comments
        self.review = review
        self.images = images
        self.shots = shots
        self.meta = meta
        self.assign = assign
    }

    /// Checks the report against the relay's rules and builds its form:
    /// `product`, `message`, `meta`, `assign`, `review` and `pins`, `shots`, then `image` once per screenshot.
    public func form(product: String, boundary: String = "FeedbackKit-\(UUID().uuidString)") throws(FeedbackError) -> MultipartForm {
        let message = trim(self.message)
        guard message.utf16.count <= FeedbackLimits.maxMessageCharacters else {
            throw .invalidReport("The message must be up to \(FeedbackLimits.maxMessageCharacters) characters.")
        }
        guard images.count <= FeedbackLimits.maxScreenshots else {
            throw .invalidReport("Up to \(FeedbackLimits.maxScreenshots) screenshots per report.")
        }
        guard let comments = CommentRules.validate(self.comments) else {
            throw .invalidReport("Up to \(FeedbackLimits.maxComments) comments per report, \(FeedbackLimits.maxCommentCharacters) characters in total.")
        }
        guard !message.isEmpty || !comments.isEmpty else {
            throw .invalidReport(images.isEmpty ? "Write a message first." : "Tap the screenshot to comment, or write a message.")
        }
        let pinReview = !images.isEmpty && (review || !comments.isEmpty)
        if !comments.isEmpty && images.isEmpty {
            throw .invalidReport("The screenshot could not be saved. Retry to keep the comment locations.")
        }
        if comments.contains(where: { ($0.image ?? 0) >= max(1, images.count) }) {
            throw .invalidReport("The screenshot could not be saved. Retry to keep the comment locations.")
        }
        let limit = FeedbackLimits.imageBytes(screenshots: images.count)
        if images.contains(where: { $0.data.count > limit }) { throw .imageTooLarge }
        var form = MultipartForm(boundary: boundary)
        form.add("product", product)
        form.add("message", message)
        form.add("meta", meta.json)
        if assign { form.add("assign", "1") }
        if pinReview {
            form.add("review", "1")
            form.add("pins", CommentRules.json(comments))
        }
        if !shots.isEmpty, !images.isEmpty { form.add("shots", Self.json(shots)) }
        for image in images { form.add("image", filename: image.filename, contentType: image.mimeType, data: image.data) }
        return form
    }

    /// The `shots` field: `[{"capturedAt":"2026-12-07T18:00:00.000Z","route":"/settings"}]`.
    static func json(_ shots: [Shot]) -> String {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let list: [[String: String]] = shots.map { shot in
            var object: [String: String] = [:]
            if let route = shot.route { object["route"] = route }
            if let date = shot.capturedAt { object["capturedAt"] = formatter.string(from: date) }
            return object
        }
        let data = (try? JSONSerialization.data(withJSONObject: list, options: [.sortedKeys, .withoutEscapingSlashes])) ?? Data("[]".utf8)
        return String(decoding: data, as: UTF8.self)
    }
}
