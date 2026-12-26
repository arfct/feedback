import CoreGraphics
import Foundation

/// The sheet's editing state, kept apart from the views so it can be tested:
/// one page per screenshot of the report, each with numbered comments placed
/// by tapping (a point) or dragging (a region) and its drawings; the selected
/// page, the focused comment's bubble, and the report's one message.
///
/// `comments` and `markup` are the selected page's. Comments are numbered
/// across the report, page by page, and the limits count every page.
public struct RevisionDraft: Equatable, Sendable {
    public enum Tool: Equatable, Sendable {
        case comment
        case draw(RevisionMarkup.Tool)
    }

    /// One screenshot's comments and drawings.
    public struct Page: Equatable, Sendable {
        public var comments: [RevisionComment] = []
        public var markup: [RevisionMarkup] = []
        public init(comments: [RevisionComment] = [], markup: [RevisionMarkup] = []) {
            self.comments = comments
            self.markup = markup
        }
    }

    /// One per screenshot, in the tray's order; never empty.
    public private(set) var pages: [Page] = [Page()]
    /// The page the canvas shows and the tools work on.
    public private(set) var selected = 0

    /// The selected page's comments.
    public var comments: [RevisionComment] {
        get { pages[selected].comments }
        set { pages[selected].comments = newValue }
    }

    /// The selected page's drawings.
    public var markup: [RevisionMarkup] {
        get { pages[selected].markup }
        set { pages[selected].markup = newValue }
    }

    public var tool: Tool = .comment
    /// The comment whose bubble is expanded into an editor.
    public private(set) var focused: Int?
    /// The focused comment was placed just now (Cancel discards it).
    public private(set) var fresh = false
    /// The optional message about the whole screen, written on the confirmation step.
    public var message = ""
    /// The last thing the sheet should tell the tester, or nil.
    public var status: String?

    /// What was said and drawn, by time.
    public private(set) var speech = SpeechAndInk()

    public init() {}

    /// The focused comment's text, for the bubble's editor.
    public var focusedText: String {
        get { focused.map { comments[$0].text } ?? "" }
        set { if let focused { comments[focused].text = newValue } }
    }

    // MARK: Placing and focusing

    /// A tap on the screenshot: collapses an open bubble, or revises the region
    /// under the tap, or places a new numbered point.
    public mutating func tap(x: Double, y: Double) {
        if focused != nil {
            collapse()
            return
        }
        if let area = region(atX: x, y: y) {
            focus(area)
            return
        }
        add(RevisionComment(x: clamp(x), y: clamp(y), text: ""))
    }

    /// A drag across the screenshot: a numbered region.
    public mutating func drag(from a: CGPoint, to b: CGPoint) {
        if focused != nil, !collapse() { return }
        let x = clamp(min(a.x, b.x)), y = clamp(min(a.y, b.y))
        let w = clamp(clamp(max(a.x, b.x)) - x), h = clamp(clamp(max(a.y, b.y)) - y)
        guard w > 0, h > 0 else { return tap(x: a.x, y: a.y) }
        add(RevisionComment(x: x, y: y, w: w, h: h, text: ""))
    }

    mutating func add(_ comment: RevisionComment) {
        guard commentCount < RevisionLimits.maxComments else {
            status = "Use up to \(RevisionLimits.maxComments) comments."
            return
        }
        comments.append(comment)
        focused = comments.count - 1
        fresh = true
        status = nil
    }

    /// Expands a bubble. Saving the open one may drop it when empty and shift the numbers.
    public mutating func focus(_ index: Int) {
        guard comments.indices.contains(index), index != focused else { return }
        let target = comments[index]
        guard collapse() else { return }
        focused = comments.firstIndex(of: target)
        fresh = false
        status = nil
    }

    /// Saves the focused comment, or drops it when empty. False when it can't be saved.
    @discardableResult
    public mutating func collapse() -> Bool {
        guard let index = focused else { return true }
        let text = trim(comments[index].text)
        if text.isEmpty {
            comments.remove(at: index)
            focused = nil
            fresh = false
            return true
        }
        let elsewhere = pages.enumerated().reduce(0) { sum, page in
            page.offset == selected ? sum : sum + page.element.comments.reduce(0) { $0 + $1.text.utf16.count }
        }
        let others = elsewhere + comments.enumerated().reduce(0) { $0 + ($1.offset == index ? 0 : $1.element.text.utf16.count) }
        if others + text.utf16.count > RevisionLimits.maxCommentCharacters {
            status = "Comments can total \(RevisionLimits.maxCommentCharacters.formatted()) characters. Shorten this comment before saving it."
            return false
        }
        comments[index].text = text
        focused = nil
        fresh = false
        return true
    }

    /// Deletes the focused comment; the rest renumber.
    public mutating func deleteFocused() {
        guard let index = focused else { return }
        comments.remove(at: index)
        focused = nil
        fresh = false
        status = "Comment \(numberOffset + index + 1) removed."
    }

    /// The smallest region containing a point.
    public func region(atX x: Double, y: Double) -> Int? {
        comments.enumerated()
            .filter { $0.element.contains(x: x, y: y) }
            .min { ($0.element.w! * $0.element.h!) < ($1.element.w! * $1.element.h!) }?
            .offset
    }

    // MARK: Pages

    /// Comments on every page.
    public var commentCount: Int { pages.reduce(0) { $0 + $1.comments.count } }

    /// The number of the selected page's first comment, less one: comments are numbered across the report.
    public var numberOffset: Int { number(offsetOf: selected) }

    /// The comments on the pages before `page`.
    public func number(offsetOf page: Int) -> Int {
        pages.prefix(max(0, min(page, pages.count))).reduce(0) { $0 + $1.comments.count }
    }

    /// Shows another page. False when the open bubble can't be saved.
    @discardableResult
    public mutating func select(page: Int) -> Bool {
        guard pages.indices.contains(page) else { return false }
        guard page != selected else { return true }
        guard collapse() else { return false }
        selected = page
        status = nil
        speech.closeMark()
        return true
    }

    /// Adds pages until there is one per screenshot, as the tray grows between sheets.
    public mutating func syncPages(count: Int) {
        while pages.count < count { pages.append(Page()) }
    }

    /// Adds an empty page for a new screenshot and selects it.
    public mutating func addPage() {
        collapse()
        pages.append(Page())
        selected = pages.count - 1
        speech.closeMark()
    }

    /// Removes a screenshot's page with its comments and drawings; the rest renumber.
    /// The last page stays.
    public mutating func removePage(_ page: Int) {
        guard pages.count > 1, pages.indices.contains(page) else { return }
        if page == selected {
            focused = nil
            fresh = false
        }
        pages.remove(at: page)
        if selected > page || selected >= pages.count { selected = max(0, selected - 1) }
        status = nil
        forgetErasedMarks()
    }

    // MARK: Drawing

    public mutating func select(_ tool: Tool) {
        if tool != .comment, !collapse() { return }
        self.tool = tool
    }

    public mutating func addMarkup(_ shape: RevisionMarkup) {
        guard shape.isVisible else { return }
        markup.append(shape)
    }

    public var canUndo: Bool { !markup.isEmpty }

    /// Drawings on any page.
    public var hasMarkup: Bool { pages.contains { !$0.markup.isEmpty } }

    public mutating func undo() {
        _ = markup.popLast()
        forgetErasedMarks()
    }

    private mutating func forgetErasedMarks() {
        speech.closeMark()
        speech.keep(Set(pages.flatMap { $0.markup.compactMap(\.mark) }))
    }

    // MARK: Speaking

    /// How far a spoken comment's region reaches past its drawing.
    static let markMargin = 0.01

    /// Adds a drawing that words can be about, with when it was drawn.
    public mutating func addInk(_ shape: RevisionMarkup, start: TimeInterval, end: TimeInterval) {
        guard shape.isVisible, shape.tool != .redact else { return addMarkup(shape) }
        var shape = shape
        let id = speech.stroke(bounds: shape.bounds, start: start, end: end)
        shape.mark = id
        markup.append(shape)
        // Another stroke of a mark already commented on: its region grows.
        if let index = comments.firstIndex(where: { $0.mark == id }), let region = region(ofMark: id, page: selected) {
            comments[index].x = region.x
            comments[index].y = region.y
            comments[index].w = region.w
            comments[index].h = region.h
        }
    }

    /// Words from the microphone. They wait in `speech` until `settleSpeech`.
    public mutating func hear(_ words: [SpokenWord]) {
        speech.heard(SpokenPhrase.split(words))
    }

    /// Writes what was said into the open comment, the comment of the drawing
    /// it was about, or the message. `all` leaves nothing waiting.
    public mutating func settleSpeech(now: TimeInterval, drawing: Bool = false, all: Bool = false) {
        for (phrase, target) in speech.settle(now: now, drawing: drawing, all: all) {
            if focused != nil {
                focusedText = phrase.appended(to: focusedText)
            } else if case .mark(let id) = target, comment(phrase, onMark: id) {
                continue
            } else {
                message = phrase.appended(to: message)
            }
        }
    }

    /// False when the drawing is gone or the comment limits are reached.
    private mutating func comment(_ phrase: SpokenPhrase, onMark id: Int) -> Bool {
        let used = pages.reduce(0) { $0 + $1.comments.reduce(0) { $0 + $1.text.utf16.count } }
        guard used + phrase.text.utf16.count + 1 <= RevisionLimits.maxCommentCharacters else { return false }
        for page in pages.indices {
            if let index = pages[page].comments.firstIndex(where: { $0.mark == id }) {
                pages[page].comments[index].text = phrase.appended(to: pages[page].comments[index].text)
                return true
            }
            if var comment = region(ofMark: id, page: page) {
                guard commentCount < RevisionLimits.maxComments else { return false }
                comment.text = phrase.appended(to: "")
                pages[page].comments.append(comment)
                return true
            }
        }
        return false
    }

    /// An empty comment around a mark's drawing on `page`.
    private func region(ofMark id: Int, page: Int) -> RevisionComment? {
        let shapes = pages[page].markup.filter { $0.mark == id }
        guard !shapes.isEmpty else { return nil }
        let bounds = shapes.reduce(CGRect.null) { $0.union($1.bounds) }.insetBy(dx: -Self.markMargin, dy: -Self.markMargin)
        let x = clamp(bounds.minX), y = clamp(bounds.minY)
        var comment = RevisionComment(x: x, y: y, w: clamp(clamp(bounds.maxX) - x), h: clamp(clamp(bounds.maxY) - y), text: "")
        comment.mark = id
        return comment
    }

    /// The pages with a spoken comment, whose text is worth reading.
    var pagesWithMarks: [Int] { pages.indices.filter { page in pages[page].comments.contains { $0.mark != nil } } }

    /// Notes what each spoken comment's drawing covers on `page`.
    mutating func describeMarks(page: Int, words: [InkGesture.ScreenWord], aspect: CGFloat) {
        guard pages.indices.contains(page) else { return }
        for index in pages[page].comments.indices {
            guard let id = pages[page].comments[index].mark else { continue }
            pages[page].comments[index].subject = InkGesture.describe(pages[page].markup.filter { $0.mark == id }, words: words, aspect: aspect)
        }
    }

    /// The comments with their subjects in the text, as long as the relay's limit allows.
    static func withSubjects(_ comments: [RevisionComment]) -> [RevisionComment] {
        var room = RevisionLimits.maxCommentCharacters - comments.reduce(0) { $0 + $1.text.utf16.count }
        return comments.map { comment in
            guard let subject = comment.subject, !trim(comment.text).isEmpty else { return comment }
            let added = " (\(subject))"
            guard added.utf16.count <= room else { return comment }
            room -= added.utf16.count
            var comment = comment
            comment.text = trim(comment.text) + added
            return comment
        }
    }

    // MARK: Sending

    /// Ready for the confirmation step: the open bubble saved.
    public mutating func prepareToSend() -> Bool {
        collapse()
    }

    /// What goes to the relay for the selected page alone. Pin mode, or any comment, sends `review=1` with the comments.
    public func report(image: RevisionReport.Image?, pinMode: Bool, meta: RevisionMeta) -> RevisionReport {
        RevisionReport(message: message, comments: Self.withSubjects(comments), review: pinMode || !comments.isEmpty, image: image, meta: meta)
    }

    /// The pages a report sends, in order. A relay that names no `maxScreenshots`
    /// keeps only the first image, so it gets the selected page alone.
    public func pagesToSend(maxScreenshots: Int?) -> [Int] {
        guard let maxScreenshots, maxScreenshots > 1 else { return [selected] }
        return Array(pages.indices.prefix(min(maxScreenshots, RevisionLimits.maxScreenshots)))
    }

    /// What goes to the relay: the pages `pagesToSend(maxScreenshots:)` names, with
    /// `images` and `shots` in that order. Each comment carries its image's index when
    /// the relay reads it.
    public func report(images: [RevisionReport.Image], shots: [RevisionReport.Shot], pinMode: Bool, meta: RevisionMeta, maxScreenshots: Int?) -> RevisionReport {
        let sent = pagesToSend(maxScreenshots: maxScreenshots)
        let indexed = maxScreenshots != nil
        var comments: [RevisionComment] = []
        for (index, page) in sent.enumerated() {
            for var comment in pages[page].comments {
                comment.image = indexed ? index : nil
                comments.append(comment)
            }
        }
        return RevisionReport(
            message: message, comments: Self.withSubjects(comments), review: pinMode || !comments.isEmpty,
            images: images, shots: indexed ? shots : [], meta: meta
        )
    }

    public var hasContent: Bool {
        !trim(message).isEmpty || pages.contains { $0.comments.contains { !trim($0.text).isEmpty } }
    }

    /// Into 0...1, rounded to 1/10000 so the JSON carries no float noise.
    func clamp(_ v: Double) -> Double { (min(1, max(0, v)) * 10_000).rounded() / 10_000 }
}
