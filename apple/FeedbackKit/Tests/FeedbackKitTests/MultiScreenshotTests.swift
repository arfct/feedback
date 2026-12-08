import CoreGraphics
import Foundation
import Testing
@testable import FeedbackKit

/// fixtures/report-multi.json: three screenshots in one report (docs/plans/2026-12-07-multi-screenshot-reports.md).
@Suite("fixtures/report-multi.json")
struct ReportMultiFixtureTests {
    struct Loaded {
        let fixture: [String: Any]
        let comments: [FeedbackComment]
        let shots: [FeedbackReport.Shot]
        let meta: FeedbackMeta
        let images: [FeedbackReport.Image]
    }

    static func load() throws -> Loaded {
        let fixture = try Fixtures.json("report-multi.json")
        let comments = try #require(CommentRules.parse(fixture["pins"]))
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        let shots = try #require(fixture["shots"] as? [[String: String]]).map {
            FeedbackReport.Shot(route: $0["route"], capturedAt: $0["capturedAt"].flatMap(iso.date(from:)))
        }
        let metaObject = try #require(fixture["meta"] as? [String: Any])
        let meta = FeedbackMeta(FeedbackMeta.parse(String(decoding: try JSONSerialization.data(withJSONObject: metaObject), as: UTF8.self)))
        let count = try #require(fixture["images"] as? Int)
        let images = (0..<count).map { i in
            FeedbackReport.Image(data: Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, UInt8(i)]), mimeType: "image/png")
        }
        return Loaded(fixture: fixture, comments: comments, shots: shots, meta: meta, images: images)
    }

    static func parts(_ report: FeedbackReport, product: String) throws -> [MultipartForm.Part] {
        let form = try report.form(product: product, boundary: "B")
        return MultipartForm.decode(form.encoded(), boundary: "B")
    }

    @Test func encodesTheFormTheWorkerFiles() throws {
        let f = try Self.load()
        let product = try #require(f.fixture["product"] as? String)
        let report = FeedbackReport(
            message: try #require(f.fixture["message"] as? String), comments: f.comments, review: true,
            images: f.images, shots: f.shots, meta: f.meta
        )
        let parts = try Self.parts(report, product: product)
        let expect = try #require(f.fixture["expect"] as? [String: Any])
        #expect(parts.map(\.name) == (expect["fields"] as? [String]))
        let pins = try #require(parts.first { $0.name == "pins" })
        let sent = try #require(try JSONSerialization.jsonObject(with: pins.data) as? [[String: Any]])
        #expect(sent.map { $0["image"] as? Int } == [0, 2, 2])
        #expect(CommentRules.parse(sent) == f.comments)
        let shots = try #require(parts.first { $0.name == "shots" })
        let sentShots = try #require(try JSONSerialization.jsonObject(with: shots.data) as? [[String: String]])
        #expect(sentShots == (f.fixture["shots"] as? [[String: String]]))
        let images = parts.filter { $0.name == "image" }
        #expect(images.map(\.data) == f.images.map(\.data))
        #expect(images.allSatisfy { $0.contentType == "image/png" && $0.filename == "screenshot.png" })
        let meta = String(decoding: try #require(parts.first { $0.name == "meta" }).data, as: UTF8.self)
        #expect(FeedbackMeta.parse(meta) == f.meta.values)
    }

    /// The sheet's draft, three pages with the fixture's comments, builds the same form.
    @Test func theDraftBuildsTheSameReport() throws {
        let f = try Self.load()
        var draft = FeedbackDraft()
        draft.syncPages(count: 3)
        for comment in f.comments {
            draft.select(page: comment.image ?? 0)
            var plain = comment
            plain.image = nil
            draft.comments.append(plain)
        }
        draft.message = try #require(f.fixture["message"] as? String)
        #expect(draft.pagesToSend(maxScreenshots: 5) == [0, 1, 2])
        let report = draft.report(images: f.images, shots: f.shots, pinMode: true, meta: f.meta, maxScreenshots: 5)
        #expect(report.comments == f.comments)
        let parts = try Self.parts(report, product: "menagerie")
        let expect = try #require(f.fixture["expect"] as? [String: Any])
        #expect(parts.map(\.name) == (expect["fields"] as? [String]))
    }

    /// A relay without `maxScreenshots` keeps only the first image: send the selected one with its comments.
    @Test func withoutMaxScreenshotsOnlyTheSelectedScreenshotIsSent() throws {
        let f = try Self.load()
        var draft = FeedbackDraft()
        draft.syncPages(count: 3)
        for comment in f.comments {
            draft.select(page: comment.image ?? 0)
            var plain = comment
            plain.image = nil
            draft.comments.append(plain)
        }
        draft.select(page: 2)
        let sent = draft.pagesToSend(maxScreenshots: nil)
        #expect(sent == [2])
        let report = draft.report(images: [f.images[2]], shots: [f.shots[2]], pinMode: true, meta: f.meta, maxScreenshots: nil)
        #expect(report.images == [f.images[2]])
        #expect(report.comments.map(\.text) == ["Too much space here", "This toggle does nothing"])
        #expect(report.comments.allSatisfy { $0.image == nil })
        let parts = try Self.parts(report, product: "menagerie")
        #expect(parts.map(\.name) == ["product", "message", "meta", "review", "pins", "image"])
        let pinsPart = try #require(parts.first { $0.name == "pins" })
        let pins = try #require(try JSONSerialization.jsonObject(with: pinsPart.data) as? [[String: Any]])
        #expect(pins.allSatisfy { $0["image"] == nil })
    }

    @Test func settingsReadMaxScreenshots() throws {
        let with = try JSONDecoder().decode(FeedbackSettings.self, from: Data(#"{"reviewMode":"pins","maxScreenshots":5}"#.utf8))
        #expect(with.maxScreenshots == 5)
        let without = try JSONDecoder().decode(FeedbackSettings.self, from: Data(#"{"reviewMode":"pins"}"#.utf8))
        #expect(without.maxScreenshots == nil)
    }

    @Test func aSixthImageOrAnOutOfRangeIndexIsRefused() throws {
        let f = try Self.load()
        let six = Array(repeating: f.images[0], count: 6)
        #expect(throws: FeedbackError.self) { try FeedbackReport(message: "Hi", images: six).form(product: "m") }
        let stray = FeedbackReport(message: "Hi", comments: [FeedbackComment(x: 0.1, y: 0.1, text: "x", image: 3)], images: f.images)
        #expect(throws: FeedbackError.self) { try stray.form(product: "m") }
    }

    @Test func eachImageGetsItsShareOfTheBudget() {
        #expect(FeedbackLimits.imageBytes(screenshots: 1) == FeedbackLimits.maxImageBytes)
        #expect(FeedbackLimits.imageBytes(screenshots: 5) == 5 * 1024 * 1024)
        let big = FeedbackReport.Image(data: Data(count: 6 * 1024 * 1024), mimeType: "image/jpeg")
        #expect(throws: FeedbackError.imageTooLarge) { try FeedbackReport(message: "Hi", images: Array(repeating: big, count: 5)).form(product: "m") }
        #expect((try? FeedbackReport(message: "Hi", images: [big]).form(product: "m")) != nil)
    }
}

@Suite struct DraftPagesTests {
    @Test func limitsCountEveryPage() {
        var draft = FeedbackDraft()
        draft.syncPages(count: 2)
        for i in 0..<FeedbackLimits.maxComments {
            draft.select(page: i % 2)
            draft.tap(x: 0.1, y: Double(i) / 40)
            draft.focusedText = "c\(i)"
            draft.collapse()
        }
        #expect(draft.commentCount == FeedbackLimits.maxComments)
        draft.tap(x: 0.9, y: 0.9)
        #expect(draft.commentCount == FeedbackLimits.maxComments)
        #expect(draft.status != nil)
    }

    @Test func charactersCountEveryPage() {
        var draft = FeedbackDraft()
        draft.syncPages(count: 2)
        draft.tap(x: 0.1, y: 0.1)
        draft.focusedText = String(repeating: "a", count: 2000)
        let saved = draft.collapse()
        #expect(saved)
        draft.select(page: 1)
        draft.tap(x: 0.1, y: 0.1)
        draft.focusedText = String(repeating: "b", count: 1001)
        let over = draft.collapse()
        #expect(!over)
    }

    @Test func numbersRunAcrossPagesAndRemovingAPageDropsItsComments() {
        var draft = FeedbackDraft()
        draft.syncPages(count: 3)
        for page in 0..<3 {
            draft.select(page: page)
            draft.tap(x: 0.5, y: 0.5)
            draft.focusedText = "p\(page)"
            draft.collapse()
        }
        draft.select(page: 2)
        #expect(draft.numberOffset == 2)
        draft.removePage(1)
        #expect(draft.pages.count == 2)
        #expect(draft.selected == 1)
        #expect(draft.comments.map(\.text) == ["p2"])
        #expect(draft.numberOffset == 1)
        draft.removePage(0)
        draft.removePage(0)
        #expect(draft.pages.count == 1)
    }

    @Test func switchingPagesSavesTheOpenBubble() {
        var draft = FeedbackDraft()
        draft.syncPages(count: 2)
        draft.tap(x: 0.2, y: 0.2)
        draft.focusedText = "kept"
        let moved = draft.select(page: 1)
        #expect(moved)
        #expect(draft.focused == nil)
        #expect(draft.pages[0].comments.map(\.text) == ["kept"])
        #expect(draft.markup.isEmpty)
        draft.addMarkup(FeedbackMarkup(tool: .box, points: [CGPoint(x: 0.1, y: 0.1), CGPoint(x: 0.3, y: 0.3)]))
        #expect(draft.pages[1].markup.count == 1)
        #expect(draft.pages[0].markup.isEmpty)
        #expect(draft.hasMarkup)
    }
}
