import AppKit
import Foundation
import Testing
import Revision

/// Answers every request of a session, as the local relay or the hosted one would.
final class StubProtocol: URLProtocol, @unchecked Sendable {
    struct Sent: Sendable { var method: String; var url: URL; var authorization: String?; var body: Data }
    struct Reply { var status = 200; var body = "{}" }

    nonisolated(unsafe) static var sent: [Sent] = []
    /// Nil refuses the connection.
    nonisolated(unsafe) static var answer: (Sent) -> Reply? = { _ in nil }
    private static let lock = NSLock()

    static var transport: URLSessionTransport {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [StubProtocol.self]
        return URLSessionTransport(session: URLSession(configuration: configuration))
    }

    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func stopLoading() {}

    override func startLoading() {
        var body = request.httpBody ?? Data()
        if let stream = request.httpBodyStream {
            stream.open()
            var buffer = [UInt8](repeating: 0, count: 4096)
            while case let count = stream.read(&buffer, maxLength: buffer.count), count > 0 { body.append(contentsOf: buffer[..<count]) }
            stream.close()
        }
        let sent = Sent(method: request.httpMethod ?? "GET", url: request.url!, authorization: request.value(forHTTPHeaderField: "Authorization"), body: body)
        let reply = Self.lock.withLock {
            Self.sent.append(sent)
            return Self.answer(sent)
        }
        guard let reply else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        client?.urlProtocol(self, didReceive: HTTPURLResponse(url: sent.url, statusCode: reply.status, httpVersion: "HTTP/1.1", headerFields: nil)!, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: Data(reply.body.utf8))
        client?.urlProtocolDidFinishLoading(self)
    }
}

/// Both relays' answers. A test changes them between requests.
final class StubRelays: @unchecked Sendable {
    var running = true, impostor = false, registered = true, refuses = false, hostedStatus = 201
    var handoffs: [String: String] = [:]

    func reply(_ sent: StubProtocol.Sent) -> StubProtocol.Reply? {
        let project = #"{"id":"menagerie","root":"\#(LocalRelayTests.root)","repo":"arfct/menagerie","product":"menagerie","listening":1}"#
        if sent.url.host() == LocalRelayTests.hosted.host() {
            return .init(status: hostedStatus, body: hostedStatus == 201 ? #"{"id":"x","number":42,"deliveries":[{"adapter":"github","state":"delivered","url":"https://github.com/arfct/demo/issues/42"}]}"# : #"{"error":"not_permitted","message":"You can't send to this product."}"#)
        }
        guard running else { return nil }
        let path = sent.url.path
        switch (sent.method, path) {
        case (_, "/.well-known/revision-local"):
            let query = URLComponents(url: sent.url, resolvingAgainstBaseURL: false)?.queryItems ?? []
            let nonce = query.first { $0.name == "nonce" }?.value ?? ""
            let proof = LocalRelayProof.make(token: impostor ? "rvl_c_abcd2345_guess" : LocalRelayTests.token, instance: LocalRelayTests.instance, port: 7384, nonce: nonce)
            return .init(body: #"{"protocol":"revision.local/1","instance":"\#(LocalRelayTests.instance)","capabilities":["reports","agents","detect","handoff"],"proof":"\#(proof)"}"#)
        case ("GET", "/local/v1/projects"): return .init(body: #"{"projects":[\#(registered ? project : "")]}"#)
        case ("POST", "/local/v1/projects"): return .init(status: 201, body: #"{"project":\#(project)}"#)
        case ("GET", "/v2/products/resolve"): return .init(body: #"{"products":[{"product":"menagerie","root":"\#(LocalRelayTests.root)","listening":1,"evidence":[{"signal":"build-path"}]}]}"#)
        case ("POST", "/v2/reports"):
            return refuses ? .init(status: 400, body: #"{"error":"invalid_envelope","message":"Refused."}"#) : .init(status: 201, body: #"{"id":"x","number":12,"statusUrl":"http://127.0.0.1:7384/r/x#st","deliveries":[{"adapter":"agent","state":"pending"}]}"#)
        default: return handoffs["\(sent.method) \(path)"].map { .init(body: $0) } ?? .init(status: path.hasSuffix("/events") ? 201 : 404)
        }
    }
}

@MainActor @Suite(.serialized) final class LocalRelayTests {
    nonisolated static let token = "rvl_c_abcd2345_EXAMPLEEXAMPLEEXAMPLEEXAMPLE0000"
    nonisolated static let instance = "b3f1c2d4-0a6e-4c1b-9f57-2d8e4a6b1c90"
    nonisolated static let root = "/Users/ada/Code/menagerie"
    nonisolated static let hosted = URL(string: "https://review.example.com")!

    let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
    let stub = StubRelays()
    lazy var local = LocalRelay(home: folder, transport: StubProtocol.transport)
    lazy var sender = ReportSender(local: local, outbox: Outbox(folder: folder.appendingPathComponent("outbox"))) {
        RevisionRelay(product: "feedback", baseURL: Self.hosted, transport: StubProtocol.transport)
    }

    init() throws {
        _ = NSApplication.shared
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        try state()
        try Self.token.write(to: folder.appendingPathComponent("token"), atomically: true, encoding: .utf8)
        StubProtocol.sent = []
        StubProtocol.answer = { [stub] in stub.reply($0) }
        sender.token = { "gho_example" }
        sender.context = ReportContext(screen: nil, mode: .window)
    }

    deinit { try? FileManager.default.removeItem(at: folder) }

    func state(url: String = "http://127.0.0.1:7384", pid: Int32 = ProcessInfo.processInfo.processIdentifier) throws {
        try #"{"protocol":"revision.local/1","instance":"\#(Self.instance)","url":"\#(url)","pid":\#(pid)}"#.write(to: folder.appendingPathComponent("relay.json"), atomically: true, encoding: .utf8)
    }

    func submission(_ destination: ReportDestination) -> RevisionSubmission {
        RevisionSubmission(message: "Hi", comments: [], screenshots: [.init(data: Data([1, 2, 3]), mediaType: "image/png", pixelWidth: 1, pixelHeight: 1)], token: "gho_example", app: ReportedApp(bundleId: "com.example.notes", name: "Notes", bundlePath: "/Users/ada/Library/Notes.app"), destination: destination)
    }

    var agent: ReportDestination { .agent(project: "menagerie", root: Self.root) }
    var both: ReportDestination { .agent(project: "menagerie", root: Self.root, also: .init(product: "demo")) }

    func reports(to host: String) throws -> [[String: Any]] {
        try StubProtocol.sent.filter { $0.url.host() == host && $0.url.path == "/v2/reports" }.map { sent in
            let text = String(decoding: sent.body, as: UTF8.self)
            let start = try #require(text.range(of: "{")), end = try #require(text.range(of: "}\r\n"))
            return try #require(try JSONSerialization.jsonObject(with: Data(text[start.lowerBound...end.lowerBound].utf8)) as? [String: Any])
        }
    }

    /// Each credential stays with its own relay.
    func checkCredentials() {
        for sent in StubProtocol.sent {
            let value = sent.authorization ?? ""
            #expect(sent.url.host() == "127.0.0.1" ? !value.contains("gho_") : !value.contains("rvl_"))
        }
    }

    // MARK: Discovery

    @Test func aWrongProofStopsBeforeTheToken() async {
        stub.impostor = true
        await #expect(throws: LocalRelay.Failure.unproven) { try await self.local.connect() }
        #expect(await local.find(app: nil, origin: nil) == nil)
        #expect(StubProtocol.sent.allSatisfy { $0.url.path == "/.well-known/revision-local" && $0.authorization == nil && $0.body.isEmpty })
        #expect(!StubProtocol.sent.contains { $0.url.absoluteString.contains("EXAMPLE") })
    }

    @Test func aStaleOrForeignStateFileMakesNoRequest() async throws {
        for (url, pid) in [("http://127.0.0.1:7384", Int32(0)), ("http://localhost:7384", getpid()), ("http://192.168.1.4:7384", getpid()), ("https://127.0.0.1:7384", getpid())] {
            try state(url: url, pid: pid)
            await #expect(throws: LocalRelay.Failure.unavailable) { try await self.local.connect() }
        }
        try state()
        try "gho_example".write(to: folder.appendingPathComponent("token"), atomically: true, encoding: .utf8)
        await #expect(throws: LocalRelay.Failure.unavailable) { try await self.local.connect() }
        try FileManager.default.removeItem(at: folder.appendingPathComponent("relay.json"))
        await #expect(throws: LocalRelay.Failure.unavailable) { try await self.local.connect() }
        #expect(StubProtocol.sent.isEmpty)
    }

    @Test func detectsWithTheBundleAndItsPath() async throws {
        let app = ReportedApp(bundleId: "com.example.notes", name: "Notes", bundlePath: "/tmp/Notes.app")
        let found = try #require(await local.find(app: app, origin: nil))
        #expect(found.projects.map(\.id) == ["menagerie"])
        #expect(found.detected.first?.evidence.first?.signal == "build-path")
        let query = try #require(StubProtocol.sent.last?.url.query())
        #expect(query.contains("bundleId=com.example.notes"))
        #expect(query.contains("path=/tmp/Notes.app"))
    }

    // MARK: Sending

    @Test func bothIsOneReportSentTwice() async throws {
        _ = try await sender.submit(submission(both))
        let local = try #require(try reports(to: "127.0.0.1").first), hosted = try #require(try reports(to: "review.example.com").first)
        #expect(local["id"] as? String == hosted["id"] as? String)
        #expect(local["product"] as? String == "menagerie")
        #expect(hosted["product"] as? String == "demo")
        let facts = (local["context"] as? [String: Any])?["x-local"] as? [String: String]
        #expect(facts == ["root": Self.root, "relay": Self.instance])
        #expect((hosted["context"] as? [String: Any])?["x-local"] == nil)
        #expect(!StubProtocol.sent.contains { String(decoding: $0.body, as: UTF8.self).contains("Notes.app") })
        let link = try #require(StubProtocol.sent.last { $0.url.path.hasSuffix("/events") })
        #expect(String(decoding: link.body, as: UTF8.self).contains("issues"))
        #expect(sender.outbox.entries.isEmpty)
        checkCredentials()
    }

    @Test func aStoppedRelayLosesNothing() async throws {
        stub.running = false
        _ = try await sender.submit(submission(agent))
        let entry = try #require(sender.outbox.entries.first)
        #expect(entry.problem == nil)
        let file = folder.appendingPathComponent("outbox/\(entry.key)/entry.json")
        #expect(try FileManager.default.attributesOfItem(atPath: file.path)[.posixPermissions] as? Int == 0o600)
        #expect(!(try String(contentsOf: file, encoding: .utf8)).contains("gho_"))
        await sender.flush()
        #expect(sender.outbox.entries.count == 1)
        stub.running = true
        StubProtocol.sent = []
        await sender.flush()
        #expect(sender.outbox.entries.isEmpty)
        #expect(try reports(to: "127.0.0.1").map { $0["id"] as? String } == [entry.envelope.id])
        #expect(try #require(StubProtocol.sent.last).body.range(of: Data([1, 2, 3])) != nil)
        checkCredentials()
    }

    @Test func theIssueReachesAnAgentThatGetsTheReportLater() async throws {
        stub.running = false
        _ = try await sender.submit(submission(both))
        #expect(sender.outbox.entries.map(\.link) == ["https://github.com/arfct/demo/issues/42"])
        stub.running = true
        await sender.flush()
        #expect(sender.outbox.entries.isEmpty)
        #expect(StubProtocol.sent.last?.url.path.hasSuffix("/events") == true)
    }

    @Test func aHostedRefusalKeepsThatHalf() async throws {
        stub.hostedStatus = 403
        _ = try await sender.submit(submission(both))
        let entry = try #require(sender.outbox.entries.first)
        #expect(!entry.isLocal)
        #expect(entry.problem == "You can't send to this product.")
        #expect(entry.envelope.context?.local == nil)
        StubProtocol.sent = []
        await sender.flush()
        #expect(StubProtocol.sent.isEmpty)
        stub.hostedStatus = 201
        await sender.flush(all: true)
        #expect(sender.outbox.entries.isEmpty)
    }

    @Test func aLocalRefusalAloneStaysInTheSheet() async {
        stub.refuses = true
        await #expect(throws: RevisionError.invalidReport("Refused.")) { try await self.sender.submit(self.submission(self.agent)) }
        #expect(sender.outbox.entries.isEmpty)
        #expect(sender.context != nil)
    }

    @Test func aFolderNobodyRegisteredIsRegisteredFirst() async throws {
        stub.registered = false
        _ = try await sender.submit(submission(agent))
        let posts = StubProtocol.sent.filter { $0.method == "POST" }.map(\.url.path)
        #expect(posts == ["/local/v1/projects", "/v2/reports"])
    }

    @Test func aHostedSendNeverAsksTheLocalRelay() async throws {
        _ = try await sender.submit(submission(.relay(product: "demo")))
        #expect(StubProtocol.sent.map { $0.url.host() } == ["review.example.com"])
        // It fails in the sheet, as before, and nothing is kept.
        stub.hostedStatus = 503
        sender.context = ReportContext(screen: nil, mode: .window)
        await #expect(throws: RevisionError.self) { try await self.sender.submit(self.submission(.relay(product: "demo"))) }
        #expect(sender.outbox.entries.isEmpty)
    }

    // MARK: Handoffs

    @Test func takesACaptureRequestOnce() async throws {
        stub.handoffs["GET /local/v1/handoffs/wait"] = #"{"handoff":{"id":"h1","kind":"capture","context":{"surface":{"kind":"web"},"page":{"url":"chrome://settings/appearance","title":"Settings - Appearance"}}}}"#
        let capture = try #require(try await Handoffs.nextCapture(local))
        #expect(capture.context?.page?.url == "chrome://settings/appearance")
        #expect(StubProtocol.sent.last?.method == "DELETE")
        stub.handoffs["GET /local/v1/handoffs/wait"] = #"{"handoffs":[]}"#
        #expect(try await Handoffs.nextCapture(local) == nil)
    }

    @Test func asksForAPageAndReadsTheAnswer() async throws {
        stub.handoffs["POST /local/v1/handoffs"] = #"{"id":"h2"}"#
        stub.handoffs["GET /local/v1/handoffs/h2"] = #"{"handoff":{"id":"h2","state":"answered","answer":{"context":{"surface":{"kind":"web","origin":"http://localhost:5173"},"page":{"url":"http://localhost:5173/a","title":"A"}},"targets":[null],"products":[]}}}"#
        var asked = false
        let page = try await Handoffs.context(local, bundleId: "com.google.Chrome", windowTitle: "A - Menagerie", capturedAt: Date()) { asked = true }
        #expect(asked)
        #expect(page?.url == "http://localhost:5173/a")
        let post = try #require(StubProtocol.sent.first { $0.method == "POST" })
        let body = try #require(try JSONSerialization.jsonObject(with: post.body) as? [String: Any])
        #expect(body["kind"] as? String == "context")
        #expect(body["browser"] as? [String: String] == ["bundleId": "com.google.Chrome", "windowTitle": "A - Menagerie"])
    }
}

extension LocalAgents.Found: @retroactive Equatable {
    public static func == (a: Self, b: Self) -> Bool { a.projects == b.projects && a.detected == b.detected }
}

extension Handoffs.Capture: Equatable {
    static func == (a: Self, b: Self) -> Bool { a.id == b.id }
}
