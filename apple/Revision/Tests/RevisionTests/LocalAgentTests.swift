#if os(macOS)
import Foundation
import Testing
@testable import Revision

/// The local relay's protocol against fixtures/local/, and the send step's local destinations.
@MainActor @Suite struct LocalAgentTests {
    typealias Shared = ReportOptionsTests

    static func object(_ envelope: ReportEnvelope) throws -> NSDictionary {
        try #require(try JSONSerialization.jsonObject(with: envelope.encoded()) as? NSDictionary)
    }

    static func answer() throws -> PageContext {
        try JSONDecoder().decode(PageContext.self, from: Data(contentsOf: Fixtures.root.appendingPathComponent("local/handoff-answer.json")))
    }

    /// The report in the fixture, made the way the app makes one. The shot's bytes are left out, as there.
    static func report(filled: Bool = true) throws -> ReportEnvelope {
        let date = { try #require(ISO8601DateFormatter().date(from: $0)) }
        let chrome = ReportedApp(bundleId: "com.google.Chrome", name: "Google Chrome", version: "142.0", windowTitle: "New animal - Menagerie", isBrowser: true)
        var context = ReportEnvelope.Context.captured(
            app: chrome,
            device: .init(platform: .macos, osVersion: "27.2", model: "Mac16,1", locale: "en-US", timezone: "America/Los_Angeles", screen: .init(width: 1728, height: 1117, scale: 2), appearance: .light),
            custom: ["capture": .string("window")]
        )
        context.local = .init(root: "/Users/ada/Code/menagerie", signal: "port", relay: "b3f1c2d4-0a6e-4c1b-9f57-2d8e4a6b1c90")
        var envelope = try ReportEnvelope.build(
            id: "a41e6b0c-5d27-4e93-b1f8-6c3d0e9a7f52", product: "menagerie", createdAt: date("2026-12-25T18:21:40Z"), kind: .bug,
            message: "The tab bar overlaps the form when the window is narrow.",
            client: .init(name: "feedback-capture-macos", version: "0.2.0", kind: .system),
            screenshots: [.init(data: Data([1]), mediaType: "image/png", pixelWidth: 2400, pixelHeight: 1600, scale: 2, capturedAt: date("2026-12-25T18:20:31Z"))],
            comments: [.init(x: 0.6104, y: 0.8312, text: "This button is cut off.")],
            context: context, routing: .init(destination: "agent")
        ).envelope
        envelope.attachments?[0].bytes = nil
        if filled { envelope.fill(from: try answer()) }
        return envelope
    }

    // MARK: Contract

    @Test func proofMatchesTheVector() throws {
        let vector = try Fixtures.json("local/proof.json")
        let proof = LocalRelayProof.make(token: try #require(vector["token"] as? String), instance: try #require(vector["instance"] as? String), port: try #require(vector["port"] as? Int), nonce: try #require(vector["nonce"] as? String))
        #expect(proof == vector["proof"] as? String)
        // The same relay's proof for another port is another proof.
        #expect(LocalRelayProof.make(token: vector["token"] as! String, instance: vector["instance"] as! String, port: 7385, nonce: vector["nonce"] as! String) != proof)
    }

    @Test func encoderReproducesTheMacReport() throws {
        #expect(try Self.object(Self.report()) == Fixtures.json("local/report-macos.json") as NSDictionary)
    }

    @Test func anAnswerFillsPageSurfaceAndTargets() throws {
        let before = try Self.report(filled: false), after = try Self.report()
        #expect(before.context?.surface?.kind == .app)
        #expect(before.context?.page == nil)
        #expect(after.context?.surface?.kind == .web)
        #expect(after.context?.surface?.origin == "http://localhost:5173")
        #expect(after.context?.surface?.bundleId == "com.google.Chrome")
        #expect(after.context?.page?.route == "/animals/new")
        #expect(after.annotations?.first?.target?.identifier == "save-animal")
        // Targets for another number of pins can't be matched up.
        var none = before
        none.fill(from: PageContext(context: try Self.answer().context, targets: []))
        #expect(none.annotations == before.annotations)
    }

    @Test func theHostedCopyHasNoLocalFacts() throws {
        let local = try Self.report()
        let hosted = local.hosted(.init(product: "menagerie-app", adapter: "github"))
        #expect(hosted.id == local.id)
        #expect(hosted.product == "menagerie-app")
        #expect(hosted.routing == .init(destination: "github"))
        #expect(local.hosted(.init(product: "menagerie-app")).routing == nil)
        let text = String(decoding: try hosted.encoded(), as: UTF8.self)
        #expect(!text.contains("x-local"))
        #expect(!text.contains("/Users/ada"))
    }

    @Test func theHostedRelayNeverGetsLocalFacts() async throws {
        let stub = StubTransport([.init(status: 201, body: #"{"id":"a"}"#)])
        var envelope = try Self.report()
        envelope.attachments = nil
        envelope.annotations = nil
        _ = try await RevisionRelay(product: "x", baseURL: relayURL, transport: stub).send(envelope, attachments: [], token: "t")
        let body = String(decoding: try #require(stub.sent.first?.httpBody), as: UTF8.self)
        #expect(body.contains("New animal"))
        #expect(!body.contains("x-local"))
    }

    @Test func destinationsSurviveSaving() throws {
        let saved: [ReportDestination] = [.agent(project: "a", root: "/a"), .agent(project: "a", root: "/a", also: .init(product: "p", adapter: "github")), .relay(product: "p"), .copyImage]
        #expect(try JSONDecoder().decode([ReportDestination].self, from: JSONEncoder().encode(saved)) == saved)
    }

    // MARK: Detection

    static func project(_ id: String = "menagerie", listening: Int = 1, signals: [String] = ["bundle"]) -> LocalProject {
        LocalProject(id: id, root: "/Users/ada/Code/\(id)", repo: "arfct/\(id)", product: id, listening: listening, evidence: signals.map { .init(signal: $0) })
    }

    static func agent(_ id: String = "menagerie", also: String? = nil) -> ReportDestination {
        .agent(project: id, root: "/Users/ada/Code/\(id)", also: also.map { HostedProduct(product: $0) })
    }

    /// Answers by path, because the send step asks for several things at once.
    final class Hosted: RevisionTransport, @unchecked Sendable {
        let matches: [String]
        init(_ matches: [String]) { self.matches = matches }
        func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
            let names = request.url?.path == "/v2/products" ? ["menagerie", "other"] : matches
            let list = names.map { #"{"product":"\#($0)","repo":"arfct/\#($0)","destinations":["github"]}"# }.joined(separator: ",")
            return (Data(#"{"products":[\#(list)]}"#.utf8), HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: nil, headerFields: nil)!)
        }
    }

    func options(_ found: LocalAgents.Found?, hosted: [String] = [], detected: ReportedApp = Shared.notes, remembered: ReportDestination? = nil, token: String? = "t") async -> RevisionReportOptions {
        let options = RevisionReportOptions(
            relay: RevisionRelay(product: "feedback", baseURL: relayURL, transport: Hosted(hosted)),
            detected: detected,
            agents: LocalAgents(startCommand: "start it") { _, _ in found },
            remembered: { _ in remembered }
        )
        options.refresh(token: token)
        await options.listing?.value
        await options.resolving?.value
        return options
    }

    @Test func preselects() async {
        let listening = Self.project(), quiet = Self.project(listening: 0)
        let cases: [(LocalAgents.Found?, [String], ReportDestination?)] = [
            (.init(projects: [listening], detected: [listening]), ["menagerie"], Self.agent()),
            (.init(projects: [quiet], detected: [quiet]), ["menagerie"], .relay(product: "menagerie")),
            (.init(projects: [quiet], detected: [quiet]), [], Self.agent()),
            (.init(projects: [listening]), [], nil),
            (nil, ["menagerie"], .relay(product: "menagerie")),
            // Two at the strongest signal: the person chooses.
            (.init(projects: [], detected: [listening, Self.project("copy")]), [], nil),
            // One stronger signal wins over a listed bundle id.
            (.init(projects: [], detected: [listening, Self.project("copy", signals: ["build-path", "bundle"])]), [], Self.agent("copy")),
            // A page's own claim selects nothing.
            (.init(projects: [], detected: [Self.project(signals: ["product"])]), [], nil),
        ]
        for (index, (found, hosted, expected)) in cases.enumerated() {
            let options = await options(found, hosted: hosted)
            #expect(options.destination == expected, "case \(index)")
            #expect(!options.destinationPicked)
        }
    }

    @Test func offersTheHostedProductBesideTheAgent() async {
        let project = Self.project()
        let options = await options(.init(projects: [project], detected: [project]), hosted: ["menagerie"])
        #expect(options.alsoTitle == "menagerie")
        #expect(!options.also)
        options.setAlso(true)
        #expect(options.destination == Self.agent(also: "menagerie"))
        // Picking the shown project again keeps both.
        options.choose(destination: Self.agent())
        #expect(options.also)
        options.choose(destination: .relay(product: "menagerie"))
        #expect(options.alsoTitle == "the local agent in menagerie")
        options.setAlso(true)
        #expect(options.destination == Self.agent(also: "menagerie"))
        options.setAlso(false)
        #expect(options.destination == Self.agent())
        options.choose(destination: .copyImage)
        #expect(options.alsoTitle == nil)
    }

    @Test func aRememberedAgentWaitsForItsRelay() async {
        let stopped = await options(nil, remembered: Self.agent())
        #expect(stopped.destination == Self.agent())
        #expect(stopped.title(Self.agent()) == "menagerie: local agent, relay not running")
        #expect(stopped.agentNote?.contains("start it") == true)
        let quiet = await options(.init(projects: [Self.project(listening: 0)]), remembered: Self.agent())
        #expect(quiet.title(Self.agent()) == "menagerie: local agent, not listening")
        #expect(quiet.agentNote?.hasSuffix("The report will wait.") == true)
        let removed = await options(.init(projects: []), remembered: Self.agent())
        #expect(removed.destination == nil)
    }

    @Test func anAgentAloneNeedsNoSignIn() async {
        let project = Self.project()
        let options = await options(.init(projects: [project], detected: [project]), token: nil)
        #expect(options.destination == Self.agent())
        let log = Shared.Log(), stub = StubTransport([])
        let model = Shared().model(options, stub: stub, log: log)
        #expect(!model.canSend)
        model.draft.message = "Hi"
        #expect(model.canSend)
        await model.send()
        #expect(log.submitted.first?.destination == Self.agent())
        options.choose(destination: Self.agent(also: "menagerie"))
        #expect(!model.canSend)
    }

    // MARK: The page's context

    static let chrome = ReportedApp(bundleId: "com.google.Chrome", name: "Google Chrome", windowTitle: "New animal - Menagerie", isBrowser: true)

    @Test func aMatchingAnswerIsFilledInAndDecides() async throws {
        let project = Self.project(signals: ["port"])
        let options = await options(.init(projects: [project], detected: [project]), detected: Self.chrome, remembered: .relay(product: "other"))
        #expect(options.destination == .relay(product: "other"))
        options.receive(try Self.answer())
        #expect(options.pageAddress == "http://localhost:5173/animals/new")
        #expect(options.pageQuestion == nil)
        #expect(options.sentPage != nil)
        await options.resolving?.value
        #expect(options.destination == Self.agent())
        // Another address is the person's own, so the extension's context no longer goes along.
        options.pageAddress = "http://localhost:5173/other"
        #expect(options.sentPage == nil)
    }

    @Test func anotherTitleIsAQuestion() async throws {
        var window = Self.chrome
        for title in ["Orrery", nil] as [String?] {
            window.windowTitle = title
            let options = await options(nil, detected: window)
            options.receive(try Self.answer())
            #expect(options.pageAddress == "")
            #expect(options.sentPage == nil)
            #expect(options.pageQuestion != nil)
            options.answerPageQuestion(title == nil)
            #expect(options.pageQuestion == nil)
            #expect(options.pageAddress == (title == nil ? "http://localhost:5173/animals/new" : ""))
        }
    }

    @Test func aTypedAddressIsNotReplacedWithoutAsking() async throws {
        let options = await options(nil, detected: Self.chrome)
        options.pageAddress = "example.com"
        options.receive(try Self.answer())
        #expect(options.pageAddress == "example.com")
        #expect(options.pageQuestion != nil)
    }
}
#endif
