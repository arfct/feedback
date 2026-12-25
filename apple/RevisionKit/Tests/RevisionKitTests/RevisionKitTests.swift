import CoreGraphics
import Foundation
import ImageIO
import Testing
@testable import RevisionKit

/// A transport that answers from a script and records what was sent.
final class StubTransport: FeedbackTransport, @unchecked Sendable {
    struct Reply { var status: Int; var body: String; var headers: [String: String] = [:] }
    private let lock = NSLock()
    private var replies: [Reply]
    private(set) var requests: [URLRequest] = []

    init(_ replies: [Reply]) { self.replies = replies }

    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let reply: Reply = lock.withLock {
            requests.append(request)
            return replies.isEmpty ? Reply(status: 500, body: "{}") : replies.removeFirst()
        }
        let response = HTTPURLResponse(url: request.url!, statusCode: reply.status, httpVersion: "HTTP/1.1", headerFields: reply.headers)!
        return (Data(reply.body.utf8), response)
    }

    var sent: [URLRequest] { lock.withLock { requests } }
}

let relayURL = URL(string: "http://127.0.0.1:5184")!

@Suite struct RelayTests {
    @Test func sendsAReportWithTheTokenAndNoOrigin() async throws {
        let stub = StubTransport([.init(status: 201, body: #"{"issue":"https://github.com/arfct/menagerie/issues/9","number":9,"title":"Hi","as":"sender","screenshot":"attachment"}"#)])
        let relay = FeedbackRelay(product: "menagerie", baseURL: relayURL, transport: stub)
        let receipt = try await relay.send(FeedbackReport(message: "Hi", meta: FeedbackMeta(["platform": "iOS"])), token: "t0ken")
        #expect(receipt.number == 9)
        #expect(receipt.as == "sender")
        let request = try #require(stub.sent.first)
        #expect(request.url?.absoluteString == "http://127.0.0.1:5184/v1/reports")
        #expect(request.httpMethod == "POST")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "token t0ken")
        #expect(request.value(forHTTPHeaderField: "Origin") == nil)
        let type = try #require(request.value(forHTTPHeaderField: "Content-Type"))
        let boundary = String(try #require(type.split(separator: "=").last))
        let parts = MultipartForm.decode(try #require(request.httpBody), boundary: boundary)
        #expect(parts.map(\.name) == ["product", "message", "meta"])
    }

    @Test func sendAndAssignAddsAssignAndReadsTheReceipt() async throws {
        let stub = StubTransport([.init(status: 201, body: #"{"issue":"https://github.com/arfct/menagerie/issues/9","number":9,"as":"sender","assignee":"artifact-agent","assigned":true}"#)])
        let relay = FeedbackRelay(product: "menagerie", baseURL: relayURL, transport: stub)
        let receipt = try await relay.send(FeedbackReport(message: "Hi", assign: true), token: "t0ken")
        #expect(receipt.assignee == "artifact-agent")
        #expect(receipt.assigned == true)
        let request = try #require(stub.sent.first)
        let type = try #require(request.value(forHTTPHeaderField: "Content-Type"))
        let boundary = String(try #require(type.split(separator: "=").last))
        let parts = MultipartForm.decode(try #require(request.httpBody), boundary: boundary)
        #expect(parts.map(\.name) == ["product", "message", "meta", "assign"])
    }

    @Test func mapsAnInvalidToken() async {
        let stub = StubTransport([.init(status: 401, body: #"{"error":"invalid_token","message":"GitHub rejected the token."}"#)])
        let relay = FeedbackRelay(product: "menagerie", baseURL: relayURL, transport: stub)
        await #expect(throws: FeedbackError.invalidToken) { try await relay.send(FeedbackReport(message: "Hi"), token: "old") }
    }

    @Test func mapsRateLimitsWithRetryAfter() async {
        let stub = StubTransport([.init(status: 429, body: #"{"error":"rate_limited","message":"Too many reports."}"#, headers: ["Retry-After": "120"])])
        let relay = FeedbackRelay(product: "menagerie", baseURL: relayURL, transport: stub)
        await #expect(throws: FeedbackError.rateLimited(retryAfter: 120)) { try await relay.send(FeedbackReport(message: "Hi")) }
    }

    @Test func mapsOtherRefusalsAndNonJSON() async {
        let stub = StubTransport([
            .init(status: 400, body: #"{"error":"unknown_product","message":"Unknown product."}"#),
            .init(status: 502, body: "<html>Bad gateway</html>"),
        ])
        let relay = FeedbackRelay(product: "nope", baseURL: relayURL, transport: stub)
        await #expect(throws: FeedbackError.rejected(status: 400, code: "unknown_product", message: "Unknown product.")) { try await relay.send(FeedbackReport(message: "Hi")) }
        await #expect(throws: FeedbackError.badResponse(status: 502)) { try await relay.send(FeedbackReport(message: "Hi")) }
    }

    @Test func refusesReportsTheRelayWouldRefuseBeforeSending() async {
        let stub = StubTransport([])
        let relay = FeedbackRelay(product: "menagerie", baseURL: relayURL, transport: stub)
        await #expect(throws: FeedbackError.self) { try await relay.send(FeedbackReport(message: "  ")) }
        let many = Array(repeating: FeedbackComment(x: 0.5, y: 0.5, text: "x"), count: 21)
        await #expect(throws: FeedbackError.self) {
            try await relay.send(FeedbackReport(message: "", comments: many, review: true, image: .init(data: Data([0x89, 0x50]), mimeType: "image/png")))
        }
        await #expect(throws: FeedbackError.self) { try await relay.send(FeedbackReport(message: "", comments: [FeedbackComment(x: 0.5, y: 0.5, text: "No image")])) }
        #expect(stub.sent.isEmpty)
    }

    @Test func readsSettingsWithDefaults() async throws {
        let stub = StubTransport([
            .init(status: 200, body: #"{"reviewMode":"markup","webReview":false}"#),
            .init(status: 200, body: #"{"reviewMode":"something-new"}"#),
            .init(status: 200, body: #"{"reviewMode":"pins","webReview":false,"assignee":"artifact-agent"}"#),
        ])
        let relay = FeedbackRelay(product: "menagerie", baseURL: relayURL, transport: stub)
        #expect(try await relay.settings() == FeedbackSettings(reviewMode: .markup, webReview: false, autoCreateIssues: nil))
        let unknown = try await relay.settings()
        #expect(unknown.reviewMode == .pins)
        #expect(unknown.assignee == nil)
        #expect(try await relay.settings().assignee == "artifact-agent")
        #expect(stub.sent.first?.url?.absoluteString == "http://127.0.0.1:5184/v1/settings?product=menagerie")
    }

    @Test func readsTheDestination() async throws {
        let stub = StubTransport([
            .init(status: 200, body: #"{"reviewMode":"pins","destination":"inbox"}"#),
            .init(status: 200, body: #"{"reviewMode":"pins","destination":"github"}"#),
            .init(status: 200, body: #"{"reviewMode":"pins"}"#),
            .init(status: 200, body: #"{"reviewMode":"pins","destination":"somewhere-new"}"#),
        ])
        let relay = FeedbackRelay(product: "demo", baseURL: relayURL, transport: stub)
        #expect(try await relay.settings().destination == .inbox)
        #expect(try await relay.settings().destination == .github)
        #expect(try await relay.settings().destination == nil)
        #expect(try await relay.settings().destination == nil)
    }

    @Test func aFiledReceiptStillHasItsIssue() async throws {
        let stub = StubTransport([.init(status: 201, body: #"{"issue":"https://github.com/arfct/menagerie/issues/9","number":9,"as":"relay"}"#)])
        let relay = FeedbackRelay(product: "menagerie", baseURL: relayURL, transport: stub)
        let receipt = try await relay.send(FeedbackReport(message: "Hi"))
        #expect(receipt.issue == "https://github.com/arfct/menagerie/issues/9")
        #expect(receipt.entry == nil)
        #expect(!receipt.isInbox)
    }

    @Test func whoamiSendsTheToken() async throws {
        let stub = StubTransport([.init(status: 200, body: #"{"login":"octocat","canWrite":true}"#)])
        let relay = FeedbackRelay(product: "menagerie", baseURL: relayURL, transport: stub)
        #expect(try await relay.whoami(token: "abc") == FeedbackIdentity(login: "octocat", canWrite: true))
        #expect(stub.sent.first?.value(forHTTPHeaderField: "Authorization") == "token abc")
        #expect(stub.sent.first?.url?.query == "product=menagerie")
    }
}

/// Records the sleeps the sign-in asks for, without waiting.
final class Clock: @unchecked Sendable {
    private let lock = NSLock()
    private var slept: [Duration] = []
    private var offset: Duration = .zero
    let start = ContinuousClock.now
    var sleeps: [Duration] { lock.withLock { slept } }
    func sleep(_ d: Duration) { lock.withLock { slept.append(d); offset += d } }
    func now() -> ContinuousClock.Instant { lock.withLock { start + offset } }
}

@Suite struct DeviceFlowTests {
    @Test func startsTheFlow() async throws {
        let stub = StubTransport([.init(status: 200, body: #"{"device_code":"dc","user_code":"WDJB-MJHT","verification_uri":"https://github.com/login/device","expires_in":900,"interval":5}"#)])
        let relay = FeedbackRelay(product: "menagerie", baseURL: relayURL, transport: stub)
        let code = try await relay.startDeviceFlow()
        #expect(code.userCode == "WDJB-MJHT")
        #expect(code.interval == 5)
        #expect(stub.sent.first?.httpMethod == "POST")
        #expect(stub.sent.first?.url?.path == "/v1/auth/device")
    }

    @Test func pollsAtTheIntervalAndSlowsDown() async throws {
        let stub = StubTransport([
            .init(status: 200, body: #"{"error":"authorization_pending"}"#),
            .init(status: 200, body: #"{"error":"slow_down","interval":10}"#),
            .init(status: 200, body: #"{"error":"slow_down"}"#),
            .init(status: 200, body: #"{"access_token":"gho_x","token_type":"bearer","scope":""}"#),
        ])
        let relay = FeedbackRelay(product: "menagerie", baseURL: relayURL, transport: stub)
        let clock = Clock()
        let signIn = FeedbackDeviceSignIn(relay: relay, sleep: { clock.sleep($0) }, now: { clock.now() })
        let token = try await signIn.waitForToken(FeedbackDeviceCode(deviceCode: "dc", userCode: "C", verificationURI: "u", interval: 5, expiresIn: 900))
        #expect(token == "gho_x")
        #expect(clock.sleeps == [.seconds(5), .seconds(5), .seconds(10), .seconds(15)])
        let body = try #require(stub.sent.first?.httpBody)
        #expect((try JSONSerialization.jsonObject(with: body) as? [String: String]) == ["device_code": "dc"])
        #expect(stub.sent.first?.url?.path == "/v1/auth/device/poll")
    }

    @Test func stopsWhenTheCodeExpiresOrIsDenied() async {
        let relay = { (body: String) in FeedbackRelay(product: "m", baseURL: relayURL, transport: StubTransport(Array(repeating: .init(status: 200, body: body), count: 400))) }
        let code = FeedbackDeviceCode(deviceCode: "dc", userCode: "C", verificationURI: "u", interval: 5, expiresIn: 900)
        for body in [#"{"error":"expired_token"}"#, #"{"error":"access_denied"}"#, #"{"error":"authorization_pending"}"#] {
            let clock = Clock()
            let signIn = FeedbackDeviceSignIn(relay: relay(body), sleep: { clock.sleep($0) }, now: { clock.now() })
            await #expect(throws: FeedbackError.self) { try await signIn.waitForToken(code) }
        }
    }
}

@Suite struct TokenStoreTests {
    @Test func memoryStoreKeepsAndClears() {
        let store = MemoryTokenStore()
        #expect(store.token() == nil)
        store.save(token: "t", login: "octocat")
        #expect(store.token() == "t")
        #expect(store.login() == "octocat")
        store.clear()
        #expect(store.token() == nil)
    }

    @Test func keychainServiceIsScopedToTheRelay() {
        #expect(KeychainTokenStore(relay: URL(string: "https://feedback.artifact.com")!).service == "com.artifact.revision.token.feedback.artifact.com")
        #expect(KeychainTokenStore(relay: relayURL).service == "com.artifact.revision.token.127.0.0.1:5184")
        #expect(KeychainTokenStore(relay: relayURL).query[kSecAttrAccessGroup as String] == nil)
        #expect(KeychainTokenStore(relay: relayURL, accessGroup: "TEAM.example").query[kSecAttrAccessGroup as String] as? String == "TEAM.example")
    }
}

@Suite struct MetaTests {
    @Test func buildsMetaFromTheBundleAndProcess() {
        let meta = FeedbackMetaBuilder.current(platform: "iOS", route: "/settings")
        #expect(meta["platform"] == "iOS")
        #expect(meta["route"] == "/settings")
        #expect(meta["osVersion"]?.isEmpty == false)
        #expect(meta["device"]?.isEmpty == false)
        #expect(meta["locale"]?.isEmpty == false)
        #expect(meta["uptime"].flatMap(Int.init) != nil)
        #expect(Set(meta.values.keys).isSubset(of: FeedbackMeta.keys))
    }

    @Test func prefersTheSimulatedModel() {
        #expect(FeedbackMetaBuilder.deviceModel(environment: ["SIMULATOR_MODEL_IDENTIFIER": "iPhone18,1"]) == "iPhone18,1")
    }

    #if os(macOS)
    @Test func readsTheMacsModelNotItsArchitecture() {
        let model = FeedbackMetaBuilder.deviceModel(environment: [:])
        #expect(model.contains("Mac"))
        #expect(model != "arm64")
    }
    #endif

    @Test func dropsUnknownKeysAndCleansValues() {
        let meta = FeedbackMeta(["email": "a@b.c", "route": " /a\n/b ", "build": ""])
        #expect(meta.values == ["route": "/a /b"])
    }
}

@Suite struct DraftTests {
    @Test func tapPlacesANumberedPinAndFocusesIt() {
        var draft = FeedbackDraft()
        draft.tap(x: 0.2, y: 0.3)
        #expect(draft.comments.count == 1)
        #expect(draft.focused == 0)
        draft.focusedText = "Label cut off"
        draft.tap(x: 0.9, y: 0.9) // collapses rather than placing a second pin
        #expect(draft.focused == nil)
        #expect(draft.comments == [FeedbackComment(x: 0.2, y: 0.3, text: "Label cut off")])
    }

    @Test func dragPlacesARegionAndATapInsideRefocusesIt() {
        var draft = FeedbackDraft()
        draft.drag(from: CGPoint(x: 0.6, y: 0.5), to: CGPoint(x: 0.2, y: 0.1))
        #expect(draft.comments.first?.isRegion == true)
        #expect(abs((draft.comments.first?.w ?? 0) - 0.4) < 1e-9)
        draft.focusedText = "Too much space"
        draft.collapse()
        draft.tap(x: 0.3, y: 0.3)
        #expect(draft.focused == 0)
        #expect(draft.comments.count == 1)
    }

    @Test func emptyCommentsAreDroppedAndDeletingRenumbers() {
        var draft = FeedbackDraft()
        draft.tap(x: 0.1, y: 0.1)
        draft.collapse()
        #expect(draft.comments.isEmpty)
        for i in 0..<3 {
            draft.tap(x: 0.1 * Double(i + 1), y: 0.1)
            draft.focusedText = "c\(i)"
            draft.collapse()
        }
        draft.focus(1)
        draft.deleteFocused()
        #expect(draft.comments.map(\.text) == ["c0", "c2"])
        #expect(draft.status == "Comment 2 removed.")
    }

    @Test func refusesTheTwentyFirstComment() {
        var draft = FeedbackDraft()
        for _ in 0..<21 {
            draft.tap(x: 0.5, y: 0.5)
            draft.focusedText = "x"
            draft.collapse()
        }
        #expect(draft.comments.count == 20)
        #expect(draft.status == "Use up to 20 comments.")
    }

    @Test func keepsAnOverlongCommentOpen() {
        var draft = FeedbackDraft()
        draft.tap(x: 0.5, y: 0.5)
        draft.focusedText = String(repeating: "a", count: 3001)
        #expect(draft.collapse() == false)
        #expect(draft.focused == 0)
    }

    @Test func drawingAndUndo() {
        var draft = FeedbackDraft()
        draft.select(.draw(.box))
        draft.addMarkup(FeedbackMarkup(tool: .box, points: [CGPoint(x: 0.1, y: 0.1), CGPoint(x: 0.1, y: 0.1)]))
        #expect(!draft.canUndo)
        draft.addMarkup(FeedbackMarkup(tool: .box, points: [CGPoint(x: 0.1, y: 0.1), CGPoint(x: 0.4, y: 0.3)]))
        #expect(draft.canUndo)
        draft.undo()
        #expect(draft.markup.isEmpty)
    }

    @Test func pinModeSendsReviewEvenWithoutComments() {
        var draft = FeedbackDraft()
        draft.message = "Whole screen"
        let image = FeedbackReport.Image(data: Data([1]), mimeType: "image/png")
        #expect(draft.report(image: image, pinMode: true, meta: FeedbackMeta()).review)
        #expect(!draft.report(image: image, pinMode: false, meta: FeedbackMeta()).review)
    }
}

@Suite struct BubbleLayoutTests {
    let screen = CGRect(x: 16, y: 60, width: 370, height: 700)

    @Test func sitsBelowRightOfThePin() {
        let f = BubbleLayout.frame(anchor: CGPoint(x: 100, y: 200), size: CGSize(width: 200, height: 44), in: screen)
        #expect(f.origin == CGPoint(x: 110, y: 210))
    }

    @Test func flipsAndClampsNearEdges() {
        let f = BubbleLayout.frame(anchor: CGPoint(x: 380, y: 750), size: CGSize(width: 200, height: 44), in: screen)
        #expect(screen.contains(f))
        #expect(f.maxX <= 380 - BubbleLayout.gap)
        #expect(f.maxY <= 750 - BubbleLayout.gap)
        let wide = BubbleLayout.frame(anchor: CGPoint(x: 20, y: 70), size: CGSize(width: 500, height: 44), in: screen)
        #expect(wide.minX == screen.minX)
    }

    @Test func liftsTheCanvasAboveTheKeyboard() {
        #expect(BubbleLayout.lift(for: CGRect(x: 0, y: 500, width: 10, height: 100), keyboardTop: 520) == 92)
        #expect(BubbleLayout.lift(for: CGRect(x: 0, y: 100, width: 10, height: 100), keyboardTop: 520) == 0)
    }
}

@Suite struct ImageTests {
    static func checker(width: Int, height: Int) -> CGImage {
        let ctx = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
        ctx.fill(CGRect(x: 0, y: 0, width: width, height: height))
        return ctx.makeImage()!
    }

    static func pixel(_ image: CGImage, x: Int, y: Int) -> (UInt8, UInt8, UInt8) {
        let ctx = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
        ctx.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        let data = ctx.data!.assumingMemoryBound(to: UInt8.self)
        // The bitmap's memory runs top row first.
        let i = (y * image.width + x) * 4
        return (data[i], data[i + 1], data[i + 2])
    }

    @Test func burnsTheDrawingIntoThePNG() throws {
        let image = Self.checker(width: 300, height: 600)
        let markup = [
            FeedbackMarkup(tool: .redact, points: [CGPoint(x: 0, y: 0), CGPoint(x: 0.5, y: 0.25)]),
            FeedbackMarkup(tool: .box, points: [CGPoint(x: 0.6, y: 0.6), CGPoint(x: 0.9, y: 0.9)]),
        ]
        let encoded = try #require(FeedbackImageEncoder.encode(image, markup: markup))
        #expect(encoded.mimeType == "image/png")
        #expect(encoded.data.starts(with: [0x89, 0x50, 0x4E, 0x47]))
        let source = try #require(CGImageSourceCreateWithData(encoded.data as CFData, nil))
        let decoded = try #require(CGImageSourceCreateImageAtIndex(source, 0, nil))
        #expect(decoded.width == 300 && decoded.height == 600)
        // The redaction covers the top-left quarter; the bottom stays white; the box's edge is ink.
        #expect(Self.pixel(decoded, x: 20, y: 20) == (0, 0, 0))
        #expect(Self.pixel(decoded, x: 20, y: 580) == (255, 255, 255))
        let edge = Self.pixel(decoded, x: 225, y: 360) // the box's top edge
        #expect(Self.pixel(decoded, x: 225, y: 450) == (255, 255, 255)) // its inside stays clear
        #expect(edge.0 > 200 && edge.1 < 100)
    }

    @Test func fallsBackToSmallerJPEGUnderTheLimit() throws {
        let image = Self.checker(width: 400, height: 400)
        let encoded = try #require(FeedbackImageEncoder.encode(image, markup: [], limit: 1500))
        #expect(encoded.data.count <= 1500)
        #expect(encoded.mimeType == "image/jpeg" || encoded.mimeType == "image/png")
    }
}

@Suite struct PinTests {
    let bounds = CGRect(x: 10, y: 50, width: 380, height: 700)
    let size = CGSize(width: 28, height: 28)

    @Test func bottomLeftCornerOnItsPoint() {
        let pin = BubbleLayout.pin(anchor: CGPoint(x: 200, y: 300), size: size, in: bounds)
        #expect(pin.corner == .bottomLeft)
        #expect(pin.frame.origin == CGPoint(x: 200, y: 272))
    }

    @Test func rightEdgeUsesTheBottomRightCorner() {
        let pin = BubbleLayout.pin(anchor: CGPoint(x: 380, y: 300), size: size, in: bounds)
        #expect(pin.corner == .bottomRight)
        #expect(pin.frame.maxX == 380)
        #expect(pin.frame.maxY == 300)
    }

    @Test func topEdgeUsesTheTopLeftCorner() {
        let pin = BubbleLayout.pin(anchor: CGPoint(x: 100, y: 60), size: size, in: bounds)
        #expect(pin.corner == .topLeft)
        #expect(pin.frame.origin == CGPoint(x: 100, y: 60))
    }

    @Test func topRightCorner() {
        let pin = BubbleLayout.pin(anchor: CGPoint(x: 385, y: 52), size: size, in: bounds)
        #expect(pin.corner == .topRight)
        #expect(pin.frame.maxX == 385)
        #expect(pin.frame.minY == 52)
    }
}

@Suite struct EditLayoutTests {
    // iPhone 18 Pro: 402×874 pt, safe area 62 top, toolbar top at 784.
    @Test func fillsTheHeightOfATallSpace() {
        let frame = EditLayout.screenshot(image: CGSize(width: 1206, height: 2622), in: CGSize(width: 402, height: 874), top: 62, toolbarTop: 784)
        #expect(frame.maxY <= 784 - 12 + 0.001)
        #expect(frame.minY >= 62 + 12 - 0.001)
        #expect(abs((frame.minY - 74) - (772 - frame.maxY)) < 0.001)   // centred in the space
        #expect(abs(frame.midX - 201) < 0.001)
        #expect(abs(frame.width / frame.height - 1206 / 2622) < 0.001)
    }

    @Test func fillsTheWidthOfAWideSpace() {
        let frame = EditLayout.screenshot(image: CGSize(width: 1000, height: 1000), in: CGSize(width: 400, height: 900), top: 50, toolbarTop: 800)
        #expect(frame.width == 376)
        #expect(frame.minX == 12)
        #expect(abs(frame.midY - 425) < 0.001)
    }

    // iPhone Duo, closed: the system's bars run down the right side.
    @Test func staysInTheSpaceBesideASideBar() {
        let space = CGRect(x: 0, y: 30, width: 600, height: 960)
        let frame = EditLayout.screenshot(image: CGSize(width: 1398, height: 2034), in: space)
        #expect(frame.maxX <= space.maxX)
        #expect(abs(frame.midX - space.midX) < 0.001)
        #expect(frame.minY >= space.minY + 12 - 0.001)
        #expect(frame.maxY <= space.maxY - 12 + 0.001)
        // Fills one dimension of the space.
        #expect(abs(frame.width - 576) < 0.001 || abs(frame.height - 936) < 0.001)
    }

    // The strip goes on whichever side the fitted screenshot has room to spare.
    @Test func stripDownTheLeftOnAPortraitPhone() {
        // iPhone 18 Pro, inside the bars.
        let space = CGRect(x: 0, y: 106, width: 402, height: 678)
        #expect(EditLayout.stripOnLeft(image: CGSize(width: 1206, height: 2622), in: space, stripHeight: 76, columnWidth: 68))
    }

    @Test func stripAcrossTheTopOnTheDuo() {
        let space = CGRect(x: 0, y: 30, width: 600, height: 960)
        #expect(!EditLayout.stripOnLeft(image: CGSize(width: 1398, height: 2034), in: space, stripHeight: 76, columnWidth: 68))
    }

    @Test func stripAcrossTheTopForLandscapeShots() {
        let space = CGRect(x: 0, y: 106, width: 402, height: 678)
        #expect(!EditLayout.stripOnLeft(image: CGSize(width: 2622, height: 1206), in: space, stripHeight: 76, columnWidth: 68))
    }

    @Test func stripDownTheLeftOfAWideSpace() {
        // A portrait screenshot on a landscape phone.
        let space = CGRect(x: 0, y: 50, width: 874, height: 300)
        #expect(EditLayout.stripOnLeft(image: CGSize(width: 1206, height: 2622), in: space, stripHeight: 76, columnWidth: 68))
    }
}

@Suite struct DisplayCornerTests {
    @Test func scalesWithTheScreenshot() {
        #expect(DisplayCorner.scaled(62, drawnWidth: 321.6, screenWidth: 402) == 62 * 0.8)
        #expect(DisplayCorner.scaled(62, drawnWidth: 402, screenWidth: 402) == 62)
        #expect(abs(DisplayCorner.scaled(55, drawnWidth: 120, screenWidth: 400) - 16.5) < 0.0001)
    }

    @Test func squareScreensStaySquare() {
        #expect(DisplayCorner.scaled(0, drawnWidth: 300, screenWidth: 375) == 0)
    }

    @Test func degenerateSizesGiveZero() {
        #expect(DisplayCorner.scaled(55, drawnWidth: 0, screenWidth: 402) == 0)
        #expect(DisplayCorner.scaled(55, drawnWidth: 300, screenWidth: 0) == 0)
    }
}

@Suite struct DisplayCornersTableTests {
    @Test func knownScreens() {
        #expect(DisplayCorners.radius(pointSize: CGSize(width: 402, height: 874), scale: 3, idiom: .phone) == 62)
        #expect(DisplayCorners.radius(pointSize: CGSize(width: 667, height: 375), scale: 2, idiom: .phone) == 0)
    }

    @Test func unknownScreenHasNoRadius() {
        #expect(DisplayCorners.radius(pointSize: CGSize(width: 500, height: 1000), scale: 3, idiom: .phone) == nil)
    }
}
