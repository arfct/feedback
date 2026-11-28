import CoreGraphics
import Foundation

/// The sheet's editing state, kept apart from the views so it can be tested:
/// numbered comments placed by tapping (a point) or dragging (a region), the
/// focused comment's bubble, the drawings, and the whole-screen message.
public struct FeedbackDraft: Equatable, Sendable {
    public enum Tool: Equatable, Sendable {
        case comment
        case draw(FeedbackMarkup.Tool)
    }

    public var comments: [FeedbackComment] = []
    public var markup: [FeedbackMarkup] = []
    public var tool: Tool = .comment
    /// The comment whose bubble is expanded into an editor.
    public private(set) var focused: Int?
    /// The focused comment was placed just now (Cancel discards it).
    public private(set) var fresh = false
    /// The optional message about the whole screen, written on the confirmation step.
    public var message = ""
    /// The last thing the sheet should tell the tester, or nil.
    public var status: String?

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
        add(FeedbackComment(x: clamp(x), y: clamp(y), text: ""))
    }

    /// A drag across the screenshot: a numbered region.
    public mutating func drag(from a: CGPoint, to b: CGPoint) {
        if focused != nil, !collapse() { return }
        let x = clamp(min(a.x, b.x)), y = clamp(min(a.y, b.y))
        let w = clamp(clamp(max(a.x, b.x)) - x), h = clamp(clamp(max(a.y, b.y)) - y)
        guard w > 0, h > 0 else { return tap(x: a.x, y: a.y) }
        add(FeedbackComment(x: x, y: y, w: w, h: h, text: ""))
    }

    mutating func add(_ comment: FeedbackComment) {
        guard comments.count < FeedbackLimits.maxComments else {
            status = "Use up to \(FeedbackLimits.maxComments) comments."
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
        let others = comments.enumerated().reduce(0) { $0 + ($1.offset == index ? 0 : $1.element.text.utf16.count) }
        if others + text.utf16.count > FeedbackLimits.maxCommentCharacters {
            status = "Comments can total \(FeedbackLimits.maxCommentCharacters.formatted()) characters. Shorten this comment before saving it."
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
        status = "Comment \(index + 1) removed."
    }

    /// The smallest region containing a point.
    public func region(atX x: Double, y: Double) -> Int? {
        comments.enumerated()
            .filter { $0.element.contains(x: x, y: y) }
            .min { ($0.element.w! * $0.element.h!) < ($1.element.w! * $1.element.h!) }?
            .offset
    }

    // MARK: Drawing

    public mutating func select(_ tool: Tool) {
        if tool != .comment, !collapse() { return }
        self.tool = tool
    }

    public mutating func addMarkup(_ shape: FeedbackMarkup) {
        guard shape.isVisible else { return }
        markup.append(shape)
    }

    public var canUndo: Bool { !markup.isEmpty }

    public mutating func undo() {
        _ = markup.popLast()
    }

    // MARK: Sending

    /// Ready for the confirmation step: the open bubble saved.
    public mutating func prepareToSend() -> Bool {
        collapse()
    }

    /// What goes to the relay. Pin mode, or any comment, sends `review=1` with the comments.
    public func report(image: FeedbackReport.Image?, pinMode: Bool, meta: FeedbackMeta) -> FeedbackReport {
        FeedbackReport(message: message, comments: comments, review: pinMode || !comments.isEmpty, image: image, meta: meta)
    }

    public var hasContent: Bool {
        !trim(message).isEmpty || comments.contains { !trim($0.text).isEmpty }
    }

    /// Into 0...1, rounded to 1/10000 so the JSON carries no float noise.
    func clamp(_ v: Double) -> Double { (min(1, max(0, v)) * 10_000).rounded() / 10_000 }
}
