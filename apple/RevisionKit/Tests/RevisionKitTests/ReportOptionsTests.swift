#if os(macOS)
import AppKit
import Foundation
import Testing
@testable import RevisionKit

/// The send step's App and Destination: what is offered, what is sent, and
/// what never reaches the relay.
@MainActor @Suite struct ReportOptionsTests {
    final class Tokens: FeedbackTokenStore, @unchecked Sendable {
        var value: String?
        init(_ value: String?) { self.value = value }
        func token() -> String? { value }
        func login() -> String? { value == nil ? nil : "ada-lovelace" }
        func save(token: String, login: String?) { value = token }
        func clear() { value = nil }
    }

    final class Log {
        var copied: [[FeedbackReport.Image]] = []
        var saved: [[FeedbackReport.Image]] = []
        var delivered: [ReportDestination] = []
        var submitted: [FeedbackSubmission] = []
        var saveResult: [URL]?
    }

    static let notes = ReportedApp(bundleId: "com.example.notes", name: "Notes Example", version: "2.3.1", build: "418", windowTitle: "All notes")
    static let orrery = ReportedApp(bundleId: "org.example.orrery", name: "Orrery", version: "1.4", build: "77", windowTitle: "Planets")

    static func image() -> NSImage {
        let context = CGContext(data: nil, width: 40, height: 40, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
        context.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        context.fill(CGRect(x: 0, y: 0, width: 40, height: 40))
        return NSImage(cgImage: context.makeImage()!, size: NSSize(width: 40, height: 40))
    }

    func options(_ stub: StubTransport, log: Log = Log(), detected: ReportedApp? = notes, remembered: [String: ReportDestination] = [:]) -> FeedbackReportOptions {
        FeedbackReportOptions(
            relay: FeedbackRelay(product: "feedback", baseURL: relayURL, transport: stub),
            detected: detected,
            others: [Self.orrery, Self.notes],
            local: LocalDelivery(copy: { log.copied.append($0); return true }, save: { images, _ in log.saved.append(images); return log.saveResult }),
            remembered: { remembered[$0?.bundleId ?? "none"] },
            onDelivered: { log.delivered.append($1) }
        )
    }

    func model(_ options: FeedbackReportOptions?, stub: StubTransport, log: Log = Log(), token: String? = nil, screens: Int = 1) -> FeedbackSheetModel {
        let tray = FeedbackTray()
        for _ in 0..<screens { tray.add(FeedbackTray.Shot(image: Self.image(), capturedAt: Date(), route: "All notes")) }
        let model = FeedbackSheetModel(tray: tray, select: 0, relay: FeedbackRelay(product: "feedback", baseURL: relayURL, transport: stub), tokens: Tokens(token), route: nil, insets: NSEdgeInsetsZero, script: nil)
        model.submit = { submission throws(FeedbackError) in
            log.submitted.append(submission)
            return FeedbackReceipt(issue: nil, entry: "e", number: 4, as: "inbox")
        }
        model.options = options
        return model
    }

    func json(_ envelope: ReportEnvelope) throws -> [String: Any] {
        try #require(try JSONSerialization.jsonObject(with: envelope.encoded()) as? [String: Any])
    }

    func build(_ context: ReportEnvelope.Context? = nil, routing: ReportEnvelope.Routing? = nil) throws -> ReportAttempts.Report {
        try ReportEnvelope.build(product: "demo", message: "x", client: .init(name: "t", version: "1", kind: .system), screenshots: [], context: context, routing: routing)
    }

    // MARK: Contract

    @Test func decodesDestinationsAndTreatsMissingAsEmpty() async throws {
        let stub = StubTransport([.init(status: 200, body: #"{"products":[{"product":"demo","repo":"arfct/demo","canPush":true,"destinations":["github","slack"]},{"product":"old","repo":"arfct/old","canPush":false}]}"#)])
        let products = try await FeedbackRelay(product: "x", baseURL: relayURL, transport: stub).products(token: "t")
        #expect(products.map(\.destinations) == [["github", "slack"], []])
        #expect(products[0].choices == [.relay(product: "demo"), .relay(product: "demo", adapter: "github"), .relay(product: "demo", adapter: "slack")])
        #expect(products[1].choices == [.relay(product: "old")])
    }

    @Test func encodesRoutingDestinationOnlyWhenChosen() throws {
        let one = try json(build(routing: .init(destination: "slack")).envelope)
        #expect(one["routing"] as? [String: String] == ["destination": "slack"])
        let all = try json(build().envelope)
        #expect(all["routing"] == nil)
    }

    @Test func noneSendsASystemSurfaceAlone() throws {
        let context = try #require(try json(build(.captured(app: nil, pageURL: URL(string: "https://example.com"))).envelope)["context"] as? [String: Any])
        #expect(context["surface"] as? [String: String] == ["kind": "system"])
        #expect(context["app"] == nil)
        #expect(context["page"] == nil)
    }

    @Test func aRetryKeepsItsIdAndOtherContentGetsANewOne() throws {
        var attempts = ReportAttempts()
        let first = attempts.resolve(try build(.captured(app: Self.notes)))
        let retry = attempts.resolve(try build(.captured(app: Self.notes)))
        #expect(retry.envelope == first.envelope)
        let otherApp = attempts.resolve(try build(.captured(app: nil)))
        let otherDestination = attempts.resolve(try build(.captured(app: Self.notes), routing: .init(destination: "slack")))
        #expect(Set([first, otherApp, otherDestination].map(\.envelope.id)).count == 3)
        #expect(attempts.resolve(try build(.captured(app: Self.notes))).envelope.id == first.envelope.id)
    }

    // MARK: Choices

    @Test func anotherAppLeavesTheDetectedWindowAndPageBehind() async {
        let stub = StubTransport([]), log = Log()
        var browser = Self.notes
        browser.isBrowser = true
        let options = options(stub, detected: browser)
        #expect(options.apps.map(\.id) == ["com.example.notes", "org.example.orrery"])
        options.pageAddress = "example.com/a"
        #expect(options.pageURL?.absoluteString == "https://example.com/a")
        let model = model(options, stub: stub, log: log, token: "t")
        model.draft.message = "Hi"
        options.choose(destination: .relay(product: "demo", adapter: "slack"))
        options.choose(app: "org.example.orrery")
        await model.send()
        #expect(log.submitted.first?.app?.bundleId == "org.example.orrery")
        #expect(log.submitted.first?.app?.windowTitle == nil)
        #expect(log.submitted.first?.pageURL == nil)
        #expect(log.submitted.first?.screenshots.first?.route == nil)
        #expect(log.submitted.first?.destination == .relay(product: "demo", adapter: "slack"))
    }

    @Test func noneDropsTheScreenshotsTitles() async {
        let stub = StubTransport([]), log = Log()
        let options = options(stub, remembered: ["com.example.notes": .relay(product: "demo")])
        let model = model(options, stub: stub, log: log, token: "t")
        model.draft.message = "Hi"
        options.choose(destination: .relay(product: "demo"))
        options.choose(app: nil)
        await model.send()
        #expect(log.submitted.count == 1)
        #expect(log.submitted.first?.app == nil)
        #expect(log.submitted.first?.screenshots.first?.route == nil)
    }

    @Test func anAppSuggestsADestinationUntilOneIsPicked() {
        let options = options(StubTransport([]), remembered: ["com.example.notes": .relay(product: "demo"), "org.example.orrery": .copyImage, "none": .saveFile])
        #expect(options.destination == .relay(product: "demo"))
        options.choose(app: "org.example.orrery")
        #expect(options.destination == .copyImage)
        options.choose(app: nil)
        #expect(options.destination == .saveFile)
        options.choose(destination: .relay(product: "engine-notes"))
        options.choose(app: "com.example.notes")
        #expect(options.destination == .relay(product: "engine-notes"))
    }

    @Test func aDestinationTheRelayNoLongerListsIsCleared() async {
        let body = #"{"products":[{"product":"demo","repo":"arfct/demo","canPush":true,"destinations":["github","slack"]}]}"#
        let cases: [(ReportDestination, ReportDestination?)] = [
            (.relay(product: "gone"), nil),
            (.relay(product: "demo", adapter: "discord"), nil),
            (.relay(product: "demo", adapter: "slack"), .relay(product: "demo", adapter: "slack")),
            (.copyImage, .copyImage),
        ]
        for (saved, expected) in cases {
            // With no app there is nothing to resolve, so listing is the only request.
            let options = options(StubTransport([.init(status: 200, body: body)]), detected: nil, remembered: ["none": saved])
            options.refresh(token: "t")
            #expect(options.destination == saved)
            await options.listing?.value
            #expect(options.destination == expected)
            #expect(!options.destinationPicked)
        }
    }

    // MARK: Local destinations

    @Test func copyingTakesEveryDrawnImageAndMakesNoRequest() async throws {
        let stub = StubTransport([]), log = Log()
        let options = options(stub, log: log, remembered: ["com.example.notes": .copyImage])
        let model = model(options, stub: stub, log: log, screens: 2)
        model.draft.addMarkup(FeedbackMarkup(tool: .redact, points: [CGPoint(x: 0, y: 0), CGPoint(x: 1, y: 1)]))
        await model.start()
        await model.loadDestination()
        #expect(model.sendTitle == "Copy")
        #expect(model.canSend)
        await model.send()
        #expect(stub.sent.isEmpty)
        #expect(log.submitted.isEmpty)
        let images = try #require(log.copied.first)
        #expect(images.count == 2)
        #expect(images[0].data != images[1].data)
        #expect(log.delivered == [.copyImage])
        #expect(model.step == .finished(.copied(2)))
    }

    @Test func cancellingTheSavePanelLosesNothing() async {
        let stub = StubTransport([]), log = Log()
        let options = options(stub, log: log, remembered: ["com.example.notes": .saveFile])
        let model = model(options, stub: stub, log: log)
        model.draft.message = "Kept"
        model.goToConfirm()
        #expect(model.sendTitle == "Save")
        await model.send()
        #expect(model.step == .confirm)
        #expect(model.draft.message == "Kept")
        #expect(model.tray.count == 1)
        #expect(!model.sending)
        #expect(log.delivered.isEmpty)
        log.saveResult = [URL(fileURLWithPath: "/tmp/a.png")]
        await model.send()
        #expect(model.step == .finished(LocalResult(title: "Saved.", detail: "a.png")))
        #expect(stub.sent.isEmpty)
    }

    @Test func savingSeveralImagesNeverReplacesAFile() throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: folder) }
        let images = [FeedbackReport.Image(data: Data([1]), mimeType: "image/png"), FeedbackReport.Image(data: Data([2]), mimeType: "image/jpeg")]
        #expect(try LocalDelivery.write(images, named: "N", to: folder).map(\.lastPathComponent) == ["N 1.png", "N 2.jpg"])
        #expect(try LocalDelivery.write(images, named: "N", to: folder).map(\.lastPathComponent) == ["N 1 (2).png", "N 2 (2).jpg"])
    }

    @Test func aRelayDestinationNeedsSignInAndContent() {
        let stub = StubTransport([])
        let options = options(stub, remembered: ["com.example.notes": .relay(product: "demo")])
        let signedOut = model(options, stub: stub)
        signedOut.draft.message = "Hi"
        #expect(!signedOut.canSend)
        let signedIn = model(options, stub: stub, token: "t")
        #expect(!signedIn.canSend)
        signedIn.draft.message = "Hi"
        #expect(signedIn.canSend)
        #expect(signedIn.sendTitle == "Send")
    }

    @Test func withoutOptionsNothingChanges() {
        let model = model(nil, stub: StubTransport([]))
        #expect(!model.canSend)
        model.draft.message = "Hi"
        #expect(model.canSend)
        #expect(model.sendTitle == "Send")
    }
}
#endif
