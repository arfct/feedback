import Foundation

/// A `multipart/form-data` body, as `POST /v1/reports` reads it.
public struct MultipartForm: Sendable {
    public struct Part: Sendable, Equatable {
        public var name: String
        public var filename: String?
        public var contentType: String?
        public var data: Data
    }

    public let boundary: String
    public private(set) var parts: [Part] = []

    public init(boundary: String = "FeedbackKit-\(UUID().uuidString)") {
        self.boundary = boundary
    }

    public var contentType: String { "multipart/form-data; boundary=\(boundary)" }

    public mutating func add(_ name: String, _ value: String) {
        parts.append(Part(name: name, filename: nil, contentType: nil, data: Data(value.utf8)))
    }

    public mutating func add(_ name: String, filename: String, contentType: String, data: Data) {
        parts.append(Part(name: name, filename: filename, contentType: contentType, data: data))
    }

    /// A typed part with no filename, such as version 2's `report` part (`application/json`).
    public mutating func add(_ name: String, contentType: String, data: Data) {
        parts.append(Part(name: name, filename: nil, contentType: contentType, data: data))
    }

    public func encoded() -> Data {
        var body = Data()
        for part in parts {
            var head = "--\(boundary)\r\nContent-Disposition: form-data; name=\"\(Self.escape(part.name))\""
            if let filename = part.filename { head += "; filename=\"\(Self.escape(filename))\"" }
            head += "\r\n"
            if let type = part.contentType { head += "Content-Type: \(type)\r\n" }
            head += "\r\n"
            body.append(Data(head.utf8))
            body.append(part.data)
            body.append(Data("\r\n".utf8))
        }
        body.append(Data("--\(boundary)--\r\n".utf8))
        return body
    }

    /// Quotes and line breaks can't appear inside a quoted parameter.
    static func escape(_ value: String) -> String {
        value.replacingOccurrences(of: "\"", with: "%22")
            .replacingOccurrences(of: "\r", with: "%0D")
            .replacingOccurrences(of: "\n", with: "%0A")
    }

    /// Splits an encoded body back into parts; the tests use it to check what was sent.
    public static func decode(_ body: Data, boundary: String) -> [Part] {
        let delimiter = Data("--\(boundary)".utf8)
        var parts: [Part] = []
        var cursor = body.startIndex
        var sections: [Data] = []
        while let range = body.range(of: delimiter, in: cursor..<body.endIndex) {
            if cursor != body.startIndex { sections.append(body[cursor..<range.lowerBound]) }
            cursor = range.upperBound
        }
        for section in sections {
            var chunk = Data(section)
            if chunk.starts(with: Data("\r\n".utf8)) { chunk.removeFirst(2) }
            if chunk.suffix(2) == Data("\r\n".utf8) { chunk.removeLast(2) }
            guard let split = chunk.range(of: Data("\r\n\r\n".utf8)) else { continue }
            let head = String(decoding: chunk[..<split.lowerBound], as: UTF8.self)
            let data = Data(chunk[split.upperBound...])
            var name = "", filename: String?, type: String?
            for line in head.components(separatedBy: "\r\n") {
                if line.lowercased().hasPrefix("content-disposition:") {
                    name = parameter("name", in: line) ?? ""
                    filename = parameter("filename", in: line)
                } else if line.lowercased().hasPrefix("content-type:") {
                    type = line.dropFirst("content-type:".count).trimmingCharacters(in: .whitespaces)
                }
            }
            parts.append(Part(name: name, filename: filename, contentType: type, data: data))
        }
        return parts
    }

    static func parameter(_ key: String, in line: String) -> String? {
        guard let range = line.range(of: "; \(key)=\"") else { return nil }
        let rest = line[range.upperBound...]
        guard let end = rest.firstIndex(of: "\"") else { return nil }
        return String(rest[..<end])
    }
}
