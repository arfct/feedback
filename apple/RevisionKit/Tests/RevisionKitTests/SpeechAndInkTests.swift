import CoreGraphics
import Foundation
import Testing
@testable import RevisionKit

struct SpeechAndInkTests {
    /// Words a third of a second apart, from `start`.
    func say(_ text: String, at start: TimeInterval) -> [SpokenWord] {
        text.split(separator: " ").enumerated().map { SpokenWord(String($1), start: start + Double($0) * 0.33, end: start + Double($0) * 0.33 + 0.3) }
    }

    func circle(x: Double, y: Double, r: Double = 0.05) -> FeedbackMarkup {
        FeedbackMarkup(tool: .pen, points: (0...20).map { CGPoint(x: x + r * cos(Double($0) / 20 * 2 * .pi), y: y + r * sin(Double($0) / 20 * 2 * .pi)) })
    }

    func line(from a: CGPoint, to b: CGPoint) -> FeedbackMarkup {
        FeedbackMarkup(tool: .pen, points: (0...10).map { CGPoint(x: a.x + (b.x - a.x) * Double($0) / 10, y: a.y + (b.y - a.y) * Double($0) / 10) })
    }

    @Test func phrasesEndAtPausesAndPunctuationWithoutFillers() {
        let words = say("um this is cut off. and uh that one", at: 0) + say("is late", at: 6)
        #expect(SpokenPhrase.split(words).map(\.text) == ["this is cut off.", "and that one", "is late"])
    }

    @Test func silenceCountedInAWordStillEndsThePhrase() {
        let words = [SpokenWord("cut", start: 0, end: 0.3), SpokenWord("off", start: 0.3, end: 2.6), SpokenWord("and", start: 2.6, end: 2.9)]
        #expect(SpokenPhrase.split(words) == [SpokenPhrase("cut off", start: 0, end: 1.1), SpokenPhrase("and", start: 2.6, end: 2.9)])
    }

    @Test func eachPhraseGoesToTheDrawingItWasSaidWith() {
        var draft = FeedbackDraft()
        draft.addInk(circle(x: 0.3, y: 0.2), start: 0, end: 1)
        draft.hear(say("this label is cut off.", at: 0.5))
        draft.addInk(circle(x: 0.6, y: 0.7), start: 4, end: 5)
        draft.hear(say("and this should be blue.", at: 5.2))
        draft.hear(say("overall it feels slow.", at: 12))
        draft.settleSpeech(now: 20)
        #expect(draft.comments.map(\.text) == ["This label is cut off.", "And this should be blue."])
        #expect(draft.message == "Overall it feels slow.")
        #expect(draft.comments[0].contains(x: 0.3, y: 0.2))
        #expect(draft.comments[1].contains(x: 0.6, y: 0.7))
        #expect(CommentRules.validate(draft.comments) != nil)
    }

    @Test func wordsSaidJustBeforeDrawingWaitForTheDrawing() {
        var draft = FeedbackDraft()
        draft.hear(say("this one here", at: 0))
        draft.settleSpeech(now: 1.5)
        #expect(draft.message.isEmpty && draft.comments.isEmpty)
        // Still drawing: hold the words however long the stroke takes.
        draft.settleSpeech(now: 4, drawing: true)
        #expect(draft.speech.waiting == "this one here")
        draft.addInk(circle(x: 0.5, y: 0.5), start: 1.8, end: 4)
        draft.settleSpeech(now: 4.2)
        #expect(draft.comments.map(\.text) == ["This one here"])
    }

    @Test func aLongRemarkStaysWithItsDrawing() {
        var draft = FeedbackDraft()
        draft.addInk(circle(x: 0.5, y: 0.5), start: 0, end: 1)
        draft.hear(say("this row is wrong because the lunch is at noon and not at one.", at: 1.5))
        draft.hear(say("so move it up.", at: 6.5))
        draft.settleSpeech(now: 20)
        #expect(draft.comments.count == 1)
        #expect(draft.comments[0].text.hasSuffix("So move it up."))
        #expect(draft.message.isEmpty)
    }

    @Test func nearbyStrokesAreOneMarkAndDistantOnesAreNot() {
        var draft = FeedbackDraft()
        draft.addInk(circle(x: 0.3, y: 0.3), start: 0, end: 1)
        draft.addInk(line(from: CGPoint(x: 0.36, y: 0.3), to: CGPoint(x: 0.5, y: 0.4)), start: 1.4, end: 2)
        draft.addInk(circle(x: 0.8, y: 0.9), start: 2.3, end: 3)
        #expect(draft.speech.marks.count == 2)
        draft.hear(say("move this.", at: 0.2))
        draft.settleSpeech(now: 10)
        #expect(draft.comments.count == 1)
        #expect(draft.comments[0].contains(x: 0.5, y: 0.4))
    }

    @Test func undoneDrawingTakesNoWords() {
        var draft = FeedbackDraft()
        draft.addInk(circle(x: 0.3, y: 0.3), start: 0, end: 1)
        draft.undo()
        draft.hear(say("never mind", at: 1.2))
        draft.settleSpeech(now: 10)
        #expect(draft.comments.isEmpty)
        #expect(draft.message == "Never mind")
    }

    @Test func wordsGoToTheOpenComment() {
        var draft = FeedbackDraft()
        draft.tap(x: 0.5, y: 0.5)
        draft.hear(say("too small", at: 0))
        draft.settleSpeech(now: 5)
        #expect(draft.focusedText == "Too small")
    }

    @Test func wordsPastTheCommentLimitGoToTheMessage() {
        var draft = FeedbackDraft()
        for _ in 0..<FeedbackLimits.maxComments {
            draft.tap(x: 0.5, y: 0.5)
            draft.focusedText = "x"
            draft.collapse()
        }
        draft.addInk(circle(x: 0.3, y: 0.3), start: 0, end: 1)
        draft.hear(say("one more", at: 0.5))
        draft.settleSpeech(now: 10)
        #expect(draft.commentCount == FeedbackLimits.maxComments)
        #expect(draft.message == "One more")
    }

    @Test func drawingsSayWhatTheyCover() {
        let words: [InkGesture.ScreenWord] = [
            .init("Team", bounds: CGRect(x: 0.2, y: 0.30, width: 0.1, height: 0.02), line: 0),
            .init("lunch", bounds: CGRect(x: 0.31, y: 0.30, width: 0.1, height: 0.02), line: 0),
            .init("Cafe", bounds: CGRect(x: 0.2, y: 0.40, width: 0.1, height: 0.02), line: 1),
        ]
        func describe(_ shape: FeedbackMarkup) -> String? { InkGesture.describe([shape], words: words, aspect: 2) }
        #expect(describe(FeedbackMarkup(tool: .box, points: [CGPoint(x: 0.15, y: 0.28), CGPoint(x: 0.45, y: 0.34)])) == "circled “Team lunch”")
        #expect(describe(circle(x: 0.25, y: 0.31)) == "circled “Team”")
        #expect(describe(line(from: CGPoint(x: 0.2, y: 0.325), to: CGPoint(x: 0.42, y: 0.326))) == "underlined “Team lunch”")
        #expect(describe(line(from: CGPoint(x: 0.3, y: 0.31), to: CGPoint(x: 0.42, y: 0.311))) == "crossed out “lunch”")
        #expect(describe(circle(x: 0.8, y: 0.8)) == nil)
        #expect(describe(FeedbackMarkup(tool: .redact, points: [CGPoint(x: 0.15, y: 0.28), CGPoint(x: 0.45, y: 0.34)])) == nil)
    }

    @Test func theReportCarriesTheSubjectAndNothingInternal() throws {
        var draft = FeedbackDraft()
        draft.addInk(circle(x: 0.25, y: 0.31), start: 0, end: 1)
        draft.hear(say("wrong time", at: 0.5))
        draft.settleSpeech(now: 5)
        draft.describeMarks(page: 0, words: [.init("Lunch", bounds: CGRect(x: 0.2, y: 0.3, width: 0.1, height: 0.02), line: 0)], aspect: 2)
        let report = draft.report(images: [], shots: [], pinMode: true, meta: FeedbackMeta(), maxScreenshots: 5)
        #expect(report.comments[0].text == "Wrong time (circled “Lunch”)")
        let json = try #require(JSONSerialization.jsonObject(with: Data(CommentRules.json(report.comments).utf8)) as? [[String: Any]])
        #expect(Set(json[0].keys) == ["x", "y", "w", "h", "text", "image"])
    }
}
