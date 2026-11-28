import Foundation

/// A comment on the screenshot: a point, or a region when it has a size.
/// Coordinates are normalized to 0...1 of the image, as the relay expects.
public struct FeedbackComment: Codable, Equatable, Sendable {
    public var x: Double
    public var y: Double
    public var w: Double?
    public var h: Double?
    public var text: String

    public init(x: Double, y: Double, w: Double? = nil, h: Double? = nil, text: String) {
        self.x = x
        self.y = y
        self.w = w
        self.h = h
        self.text = text
    }

    public var isRegion: Bool { w != nil && h != nil }

    func contains(x px: Double, y py: Double) -> Bool {
        guard let w, let h else { return false }
        return px >= x && px <= x + w && py >= y && py <= y + h
    }
}

/// The relay's limits on a report (src/reports.ts and src/review.ts).
public enum FeedbackLimits {
    public static let maxComments = 20
    public static let maxCommentCharacters = 3000
    public static let maxMessageCharacters = 5000
    /// The relay accepts 10 MB; the client stays under 9.5 MB as the web sheet does.
    public static let maxImageBytes = Int(9.5 * 1024 * 1024)
}

/// The relay's `parsePoints`, so the sheet never sends a set the relay refuses.
/// Text lengths count UTF-16 code units, as JavaScript does.
public enum CommentRules {
    // Normalized sums such as 0.1 + 0.9 may land a rounding error past the edge.
    static let edge = 1 + 1e-9

    /// Validates untyped JSON (the decoded `pins` field). Nil when the relay would refuse it.
    public static func parse(_ value: Any?) -> [FeedbackComment]? {
        guard let list = value as? [Any], list.count <= FeedbackLimits.maxComments else { return nil }
        var comments: [FeedbackComment] = []
        var total = 0
        for item in list {
            guard let object = item as? [String: Any], let text = object["text"] as? String, validText(text) else { return nil }
            guard let x = number(object["x"]), let y = number(object["y"]), coordinate(x), coordinate(y) else { return nil }
            var comment = FeedbackComment(x: x, y: y, text: trim(text))
            let w = object["w"], h = object["h"]
            if w != nil || h != nil {
                guard let w = number(w), let h = number(h), extent(w), extent(h), x + w <= edge, y + h <= edge else { return nil }
                comment.w = w
                comment.h = h
            }
            total += text.utf16.count
            if total > FeedbackLimits.maxCommentCharacters { return nil }
            comments.append(comment)
        }
        return comments
    }

    /// Validates the sheet's own comments; nil when the relay would refuse them.
    public static func validate(_ comments: [FeedbackComment]) -> [FeedbackComment]? {
        parse(comments.map { comment -> [String: Any] in
            var object: [String: Any] = ["x": comment.x, "y": comment.y, "text": comment.text]
            if let w = comment.w { object["w"] = w }
            if let h = comment.h { object["h"] = h }
            return object
        })
    }

    /// The `pins` form field.
    public static func json(_ comments: [FeedbackComment]) -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        let data = (try? encoder.encode(comments)) ?? Data("[]".utf8)
        return String(decoding: data, as: UTF8.self)
    }

    static func validText(_ text: String) -> Bool {
        !trim(text).isEmpty && text.utf16.count <= FeedbackLimits.maxMessageCharacters
    }

    static func coordinate(_ value: Double) -> Bool { value >= 0 && value <= 1 }
    static func extent(_ value: Double) -> Bool { value > 0 && value <= 1 }

    /// A JSON number, not a Boolean (which JSONSerialization also hands back as NSNumber).
    static func number(_ value: Any?) -> Double? {
        guard let number = value as? NSNumber, !isBoolean(number) else { return nil }
        return number.doubleValue
    }

    static func isBoolean(_ number: NSNumber) -> Bool {
        CFGetTypeID(number) == CFBooleanGetTypeID()
    }
}

/// JavaScript's `String.prototype.trim`: whitespace and line terminators.
func trim(_ text: String) -> String {
    text.trimmingCharacters(in: .whitespacesAndNewlines)
}
