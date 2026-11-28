import Foundation

/// The `meta` form field: what the relay shows in the issue's Details table.
public struct FeedbackMeta: Equatable, Sendable {
    /// The keys the relay keeps, in its order (src/body.ts `META_KEYS`).
    public static let keys = ["version", "build", "platform", "osVersion", "device", "userAgent", "locale", "route", "uptime"]
    static let maxValue = 300

    public private(set) var values: [String: String]

    public init(_ values: [String: String] = [:]) {
        self.values = Self.sanitize(values)
    }

    public subscript(key: String) -> String? {
        get { values[key] }
        set { values = Self.sanitize(values.merging([key: newValue ?? ""]) { $1 }) }
    }

    /// The field as sent: a JSON object of the kept keys. `uptime` goes as a number.
    public var json: String {
        var object: [String: Any] = [:]
        for (key, value) in values {
            if key == "uptime", let seconds = Int(value) { object[key] = seconds } else { object[key] = value }
        }
        let data = (try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])) ?? Data("{}".utf8)
        return String(decoding: data, as: UTF8.self)
    }

    /// The relay's `parseMeta` over a raw field: allowlisted string and number
    /// values, flattened to one trimmed line of at most 300 characters each.
    public static func parse(_ raw: String?) -> [String: String] {
        guard let raw, let data = raw.data(using: .utf8),
              let object = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed]) as? [String: Any]
        else { return [:] }
        var kept: [String: String] = [:]
        for key in keys {
            guard let value = object[key] else { continue }
            let text: String
            if let string = value as? String {
                text = string
            } else if let number = value as? NSNumber, !CommentRules.isBoolean(number) {
                text = javaScriptString(number.doubleValue)
            } else {
                continue
            }
            if let line = line(text) { kept[key] = line }
        }
        return kept
    }

    static func sanitize(_ values: [String: String]) -> [String: String] {
        var kept: [String: String] = [:]
        for key in keys {
            if let value = values[key], let line = line(value) { kept[key] = line }
        }
        return kept
    }

    /// Runs of control characters become one space; the result is trimmed and cut.
    static func line(_ value: String) -> String? {
        var out = String.UnicodeScalarView()
        var inRun = false
        for scalar in value.unicodeScalars {
            if scalar.value < 0x20 || scalar.value == 0x7f {
                if !inRun { out.append(" ") }
                inRun = true
            } else {
                out.append(scalar)
                inRun = false
            }
        }
        let trimmed = trim(String(out))
        let cut = prefixUTF16(trimmed, FeedbackMeta.maxValue)
        return cut.isEmpty ? nil : cut
    }

    /// `String(number)` in JavaScript for the values a meta field carries.
    static func javaScriptString(_ value: Double) -> String {
        if value.rounded() == value, abs(value) < 1e15 { return String(Int64(value)) }
        return String(value)
    }
}

/// The first `count` UTF-16 code units, as JavaScript's `slice(0, count)`.
func prefixUTF16(_ text: String, _ count: Int) -> String {
    let units = text.utf16
    guard units.count > count else { return text }
    let end = units.index(units.startIndex, offsetBy: count)
    return String(units[..<end]) ?? String(text.prefix(count))
}

/// The relay's issue title (src/body.ts `title`), for the sheet's receipt when
/// an older relay sends none.
public enum FeedbackTitle {
    static let maxLength = 80

    public static func make(message: String, platform: String?, product: String) -> String {
        let first = message.split(separator: "\n", omittingEmptySubsequences: false)
            .map { trim(String($0)) }
            .first { !$0.isEmpty } ?? ""
        if first.isEmpty { return "Feedback from \(platform ?? product)" }
        if first.utf16.count <= maxLength { return first }
        let cut = prefixUTF16(first, maxLength - 1)
        return String(cut.reversed().drop { $0.isWhitespace }.reversed()) + "…"
    }
}
