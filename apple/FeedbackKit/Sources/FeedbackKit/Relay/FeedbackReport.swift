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

    public var message: String
    public var comments: [FeedbackComment]
    /// Sends `review=1` with `pins`, as the web sheet does in pin mode or with any comment.
    public var review: Bool
    public var image: Image?
    public var meta: FeedbackMeta
    /// Send and assign: sends `assign=1`, and the relay assigns the issue to the product's assignee.
    public var assign: Bool

    public init(message: String, comments: [FeedbackComment] = [], review: Bool = false, image: Image? = nil, meta: FeedbackMeta = FeedbackMeta(), assign: Bool = false) {
        self.message = message
        self.comments = comments
        self.review = review
        self.image = image
        self.meta = meta
        self.assign = assign
    }

    /// Checks the report against the relay's rules and builds its form.
    public func form(product: String, boundary: String = "FeedbackKit-\(UUID().uuidString)") throws(FeedbackError) -> MultipartForm {
        let message = trim(self.message)
        guard message.utf16.count <= FeedbackLimits.maxMessageCharacters else {
            throw .invalidReport("The message must be up to \(FeedbackLimits.maxMessageCharacters) characters.")
        }
        guard let comments = CommentRules.validate(self.comments) else {
            throw .invalidReport("Use up to \(FeedbackLimits.maxComments) comments with \(FeedbackLimits.maxCommentCharacters) characters in total.")
        }
        guard !message.isEmpty || !comments.isEmpty else {
            throw .invalidReport(image == nil ? "Write a message first." : "Tap the screenshot to comment, or write a message.")
        }
        let pinReview = image != nil && (review || !comments.isEmpty)
        if !comments.isEmpty && image == nil {
            throw .invalidReport("The screenshot could not be saved. Retry to keep the comment locations.")
        }
        if let image, image.data.count > FeedbackLimits.maxImageBytes { throw .imageTooLarge }
        var form = MultipartForm(boundary: boundary)
        form.add("product", product)
        form.add("message", message)
        form.add("meta", meta.json)
        if assign { form.add("assign", "1") }
        if pinReview {
            form.add("review", "1")
            form.add("pins", CommentRules.json(comments))
        }
        if let image { form.add("image", filename: image.filename, contentType: image.mimeType, data: image.data) }
        return form
    }
}
