import CoreGraphics
import Foundation

/// One word as it was heard, in seconds on the clock the strokes use.
public struct SpokenWord: Equatable, Sendable {
    public var text: String
    public var start: TimeInterval
    public var end: TimeInterval

    public init(_ text: String, start: TimeInterval, end: TimeInterval) {
        self.text = text
        self.start = start
        self.end = end
    }
}

/// Words said without a break: the unit that goes to a mark or to the message.
public struct SpokenPhrase: Equatable, Sendable {
    public var text: String
    public var start: TimeInterval
    public var end: TimeInterval

    public init(_ text: String, start: TimeInterval, end: TimeInterval) {
        self.text = text
        self.start = start
        self.end = end
    }

    /// The silence that ends a phrase. Punctuation ends one too.
    static let pause: TimeInterval = 0.6
    /// The recognizer counts the silence after a word as part of it, so a word
    /// is taken to last no longer than this.
    static let longestWord: TimeInterval = 0.8

    /// Splits heard words at pauses and punctuation, and drops "um" and "uh".
    public static func split(_ words: [SpokenWord]) -> [SpokenPhrase] {
        var phrases: [SpokenPhrase] = []
        var open: [SpokenWord] = []
        func close() {
            defer { open = [] }
            let kept = open.map { $0.text.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !isFiller($0) }
            let text = kept.joined(separator: " ")
            guard text.contains(where: { $0.isLetter || $0.isNumber }), let first = open.first, let last = open.last else { return }
            phrases.append(SpokenPhrase(text, start: first.start, end: last.end))
        }
        for var word in words {
            word.end = min(word.end, word.start + longestWord)
            if let last = open.last, word.start - last.end >= pause { close() }
            open.append(word)
            if let end = word.text.trimmingCharacters(in: .whitespacesAndNewlines).last, ".?!;".contains(end) { close() }
        }
        close()
        return phrases
    }

    static func isFiller(_ word: String) -> Bool {
        ["", "um", "umm", "uh", "uhh", "er", "erm"].contains(word.lowercased().trimmingCharacters(in: .punctuationCharacters))
    }

    /// `text` with this phrase after it, starting with a capital when it starts a sentence.
    func appended(to text: String) -> String {
        let before = trim(text)
        let starts = before.last.map { ".?!".contains($0) } ?? true
        let words = starts ? self.text.prefix(1).uppercased() + self.text.dropFirst() : self.text
        return before.isEmpty ? words : before + " " + words
    }
}

/// Strokes that belong together, such as a circle and its arrow.
public struct InkMark: Equatable, Sendable {
    public let id: Int
    public var bounds: CGRect
    public var start: TimeInterval
    public var end: TimeInterval
}

/// Matches what is said to what is drawn, by time.
///
/// Strokes near each other in time and place make one mark. A phrase goes to
/// the mark drawn while it was said, else to the closest one just before or
/// after it; a phrase with no mark near it is about the whole screen.
public struct SpeechAndInk: Equatable, Sendable {
    public enum Target: Equatable, Sendable {
        case mark(Int)
        case message
    }

    /// Strokes further apart in time than this start a new mark.
    static let strokeGap: TimeInterval = 1.2
    /// Strokes further apart on the screenshot than this start a new mark.
    static let strokeDistance: CGFloat = 0.08
    /// A phrase this soon after a mark is about it.
    static let after: TimeInterval = 4
    /// A mark this soon after a phrase is what the phrase was about.
    static let before: TimeInterval = 1.5
    /// A phrase this soon after another carries on with the same mark.
    static let carryOn: TimeInterval = 1.5

    public private(set) var marks: [InkMark] = []
    private var pending: [SpokenPhrase] = []
    private var last: (target: Target, end: TimeInterval)?
    private var nextID = 0
    /// The next stroke starts a mark, however near it is.
    private var closed = true

    public init() {}

    public static func == (a: Self, b: Self) -> Bool {
        a.marks == b.marks && a.pending == b.pending && a.nextID == b.nextID && a.closed == b.closed
    }

    /// Records a stroke and returns its mark. `bounds` are normalized to the screenshot.
    public mutating func stroke(bounds: CGRect, start: TimeInterval, end: TimeInterval) -> Int {
        if !closed, let index = marks.indices.last, start - marks[index].end <= Self.strokeGap,
           marks[index].bounds.insetBy(dx: -Self.strokeDistance, dy: -Self.strokeDistance).intersects(bounds) {
            marks[index].bounds = marks[index].bounds.union(bounds)
            marks[index].end = max(marks[index].end, end)
            return marks[index].id
        }
        nextID += 1
        closed = false
        marks.append(InkMark(id: nextID, bounds: bounds, start: start, end: end))
        return nextID
    }

    /// Ends the mark being drawn: another screenshot was chosen, or a stroke undone.
    public mutating func closeMark() { closed = true }

    /// Forgets marks whose drawing is gone.
    public mutating func keep(_ ids: Set<Int>) {
        marks.removeAll { !ids.contains($0.id) }
    }

    public mutating func heard(_ phrases: [SpokenPhrase]) {
        pending += phrases
    }

    /// Words heard and not yet given to a mark.
    public var waiting: String { pending.map(\.text).joined(separator: " ") }

    /// Hands out the phrases old enough that a mark drawn for them would have
    /// started by now. `drawing` holds them while a stroke is still under way.
    public mutating func settle(now: TimeInterval, drawing: Bool = false, all: Bool = false) -> [(phrase: SpokenPhrase, target: Target)] {
        var settled: [(SpokenPhrase, Target)] = []
        while let phrase = pending.first, all || (!drawing && now - phrase.end >= Self.before) {
            pending.removeFirst()
            let target = target(for: phrase)
            last = (target, phrase.end)
            settled.append((phrase, target))
        }
        return settled
    }

    func target(for phrase: SpokenPhrase) -> Target {
        // Drawn while it was said: the longest overlap wins.
        let during = marks.map { ($0, min($0.end, phrase.end) - max($0.start, phrase.start)) }.filter { $0.1 >= 0 }
        if let best = during.max(by: { $0.1 < $1.1 }) { return .mark(best.0.id) }
        let previous = marks.last { $0.end < phrase.start }
        let next = marks.first { $0.start > phrase.end }
        let sincePrevious = previous.map { phrase.start - $0.end } ?? .infinity
        let untilNext = next.map { $0.start - phrase.end } ?? .infinity
        if untilNext <= Self.before, untilNext < sincePrevious, let next { return .mark(next.id) }
        if let previous {
            if sincePrevious <= Self.after { return .mark(previous.id) }
            if let last, last.target == .mark(previous.id), phrase.start - last.end <= Self.carryOn { return last.target }
        }
        return .message
    }
}

/// What a drawing does to the words under it, read from its shape.
public enum InkGesture: Equatable, Sendable {
    case circled, underlined, crossedOut, marked

    var verb: String {
        switch self {
        case .circled: "circled"
        case .underlined: "underlined"
        case .crossedOut: "crossed out"
        case .marked: "marked"
        }
    }

    /// A word on the screenshot, normalized with a top-left origin.
    public struct ScreenWord: Equatable, Sendable {
        public var text: String
        public var bounds: CGRect
        /// Words of one line of text share a number.
        public var line: Int
        public init(_ text: String, bounds: CGRect, line: Int) {
            self.text = text
            self.bounds = bounds
            self.line = line
        }
        var middle: CGPoint { CGPoint(x: bounds.midX, y: bounds.midY) }
    }

    /// The longest quotation of the screen put beside a comment.
    static let maxQuote = 80

    /// "circled “Team lunch”", or nil when the drawing touches no text.
    /// - Parameter aspect: The screenshot's height over its width.
    public static func describe(_ shapes: [RevisionMarkup], words: [ScreenWord], aspect: CGFloat) -> String? {
        let drawn = shapes.filter { $0.tool != .redact }
        guard !drawn.isEmpty else { return nil }
        let bounds = drawn.reduce(CGRect.null) { $0.union($1.bounds) }
        var gesture = InkGesture.marked
        var found: [ScreenWord] = []
        let loops = drawn.filter { $0.tool == .box || $0.isLoop(aspect: aspect) }
        if !loops.isEmpty {
            gesture = .circled
            found = words.filter { word in loops.contains { $0.bounds.contains(word.middle) } }
        } else if bounds.width > 4 * bounds.height * aspect {
            // A flat line: through the words, or under them.
            let across = words.filter { min($0.bounds.maxX, bounds.maxX) - max($0.bounds.minX, bounds.minX) > 0.3 * $0.bounds.width }
            found = across.filter { abs($0.bounds.midY - bounds.midY) < 0.3 * $0.bounds.height }
            if !found.isEmpty {
                gesture = .crossedOut
            } else {
                gesture = .underlined
                let above = across.filter { $0.bounds.midY < bounds.midY && bounds.midY - $0.bounds.maxY < $0.bounds.height }
                let line = above.max { $0.bounds.maxY < $1.bounds.maxY }?.line
                found = above.filter { $0.line == line }
            }
        } else {
            found = words.filter { word in drawn.contains { $0.points.contains { word.bounds.contains($0) } } }
        }
        guard !found.isEmpty else { return nil }
        var lines: [(line: Int, words: [String])] = []
        for word in found {
            if lines.last?.line == word.line { lines[lines.count - 1].words.append(word.text) } else { lines.append((word.line, [word.text])) }
        }
        var quote = lines.map { $0.words.joined(separator: " ") }.joined(separator: ", ")
        if quote.count > maxQuote { quote = quote.prefix(maxQuote - 1).trimmingCharacters(in: .whitespaces) + "…" }
        return "\(gesture.verb) “\(quote)”"
    }
}

extension RevisionMarkup {
    /// The drawing's extent in normalized coordinates.
    var bounds: CGRect {
        guard let first = points.first else { return .null }
        var low = first, high = first
        for p in points {
            low = CGPoint(x: min(low.x, p.x), y: min(low.y, p.y))
            high = CGPoint(x: max(high.x, p.x), y: max(high.y, p.y))
        }
        return CGRect(x: low.x, y: low.y, width: high.x - low.x, height: high.y - low.y)
    }

    /// A pen stroke that goes round and comes back near its start.
    func isLoop(aspect: CGFloat) -> Bool {
        guard tool == .pen, points.count > 4, let first = points.first, let last = points.last else { return false }
        func distance(_ a: CGPoint, _ b: CGPoint) -> CGFloat { hypot(a.x - b.x, (a.y - b.y) * aspect) }
        let size = bounds
        let diagonal = hypot(size.width, size.height * aspect)
        // Twice the area the path encloses, against its bounding box: a line there and back encloses nothing.
        var area: CGFloat = 0
        for (a, b) in zip(points, points.dropFirst() + [first]) { area += a.x * b.y - b.x * a.y }
        return distance(first, last) < 0.35 * diagonal && abs(area) / 2 > 0.4 * size.width * size.height
    }
}
