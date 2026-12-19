import Foundation
import Testing
@testable import FeedbackKit

/// The Swift version 2 encoder against `fixtures/v2/report-macos-system.json`,
/// compared after parsing, as the plan's Settled 12 asks.
@Suite struct EnvelopeTests {
    static func date(_ text: String) -> Date {
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime]
        return formatter.date(from: text)!
    }

    /// The fixed inputs behind the fixture: what the capture app would collect.
    static func fixtureInputs() throws -> (envelope: ReportEnvelope, parts: [ReportPart]) {
        let shot = ReportEnvelope.Screenshot(
            data: Data(count: 913_220),
            mediaType: "image/png",
            pixelWidth: 2400,
            pixelHeight: 1600,
            scale: 2,
            capturedAt: date("2026-12-19T18:19:48Z")
        )
        let context = ReportEnvelope.Context(
            app: .init(id: "com.example.notes", version: "2.3.1", build: "418"),
            surface: .init(kind: .app, bundleId: "com.example.notes", appName: "Notes Example", windowTitle: "All notes"),
            device: .init(
                platform: .macos,
                osVersion: "26.2",
                model: "Mac16,1",
                locale: "en-US",
                timezone: "America/Los_Angeles",
                screen: .init(width: 1728, height: 1117, scale: 2),
                appearance: .dark
            )
        )
        return try ReportEnvelope.build(
            id: "0b9d4c1e-72aa-4f0e-8d3b-5a6c7e8f9012",
            product: "demo",
            createdAt: date("2026-12-19T18:20:05Z"),
            kind: .bug,
            message: "The sidebar selection is unreadable in dark mode.\n",
            client: .init(name: "feedback-capture-macos", version: "0.1.0", kind: .system),
            screenshots: [shot],
            comments: [FeedbackComment(x: 0.12, y: 0.31, w: 0.2, h: 0.05, text: "White text on light blue.", image: 0)],
            context: context
        )
    }

    static func parse(_ data: Data) throws -> NSDictionary {
        try #require(try JSONSerialization.jsonObject(with: data) as? NSDictionary)
    }

    @Test func encodesTheMacOSSystemFixture() throws {
        let (envelope, _) = try Self.fixtureInputs()
        let encoded = try Self.parse(envelope.encoded())
        let fixture = try Self.parse(Data(contentsOf: Fixtures.root.appendingPathComponent("v2/report-macos-system.json")))
        #expect(encoded == fixture)
    }

    @Test func sortsKeysAndWritesWholeSecondDates() throws {
        let (envelope, _) = try Self.fixtureInputs()
        let text = String(decoding: try envelope.encoded(), as: UTF8.self)
        #expect(text.hasPrefix(#"{"annotations":"#))
        #expect(text.contains(#""createdAt":"2026-12-19T18:20:05Z""#))
        #expect(!text.contains(#"\/"#))
    }

    @Test func decodesEveryV2FixtureAndEncodesItBack() throws {
        for name in ["report-extension.json", "report-macos-system.json", "report-android-system.json", "report-minimal.json"] {
            let data = try Data(contentsOf: Fixtures.root.appendingPathComponent("v2/\(name)"))
            let decoded = try ReportEnvelope.decoder.decode(ReportEnvelope.self, from: data)
            #expect(decoded.schema == "feedback.report/2")
            // Blocks this encoder doesn't model (console, network, actions, hierarchy, x-) are
            // dropped on decode, so only the fixtures without them round-trip whole.
            if name == "report-macos-system.json" || name == "report-minimal.json" {
                #expect(try Self.parse(decoded.encoded()) == Self.parse(data), "\(name)")
            }
        }
    }

    @Test func multipartHasAReportPartAndAShotPart() throws {
        let (envelope, parts) = try Self.fixtureInputs()
        let form = try envelope.form(parts: parts, boundary: "B")
        let decoded = MultipartForm.decode(form.encoded(), boundary: "B")
        #expect(decoded.map(\.name) == ["report", "shot-1"])
        #expect(decoded[0].contentType == "application/json")
        #expect(decoded[0].filename == nil)
        #expect(try Self.parse(decoded[0].data) == Self.parse(envelope.encoded()))
        #expect(decoded[1].contentType == "image/png")
        #expect(decoded[1].filename == "shot-1.png")
        #expect(decoded[1].data.count == 913_220)
    }

    @Test func refusesAPartWithNoAttachmentEntry() throws {
        let (envelope, parts) = try Self.fixtureInputs()
        #expect(throws: FeedbackError.self) { try envelope.form(parts: parts + [ReportPart(id: "shot-2", mediaType: "image/png", data: Data([1]))]) }
        #expect(throws: FeedbackError.self) { try envelope.form(parts: []) }
    }

    @Test func roundsAnnotationsToFourPlacesOnTheirScreenshot() throws {
        let shots = (0..<2).map { _ in ReportEnvelope.Screenshot(data: Data([1]), mediaType: "image/png", pixelWidth: 10, pixelHeight: 10) }
        let (envelope, parts) = try ReportEnvelope.build(
            product: "demo",
            message: "  ",
            client: .init(name: "t", version: "1", kind: .system),
            screenshots: shots,
            comments: [FeedbackComment(x: 0.123456, y: 0.98765, text: "Here.", image: 1)]
        )
        #expect(envelope.message == nil)
        #expect(parts.map(\.id) == ["shot-1", "shot-2"])
        let annotation = try #require(envelope.annotations?.first)
        #expect(annotation.attachment == "shot-2")
        #expect(annotation.x == 0.1235)
        #expect(annotation.y == 0.9877)
        #expect(annotation.text == "Here.")
        #expect(annotation.w == nil)
        #expect(envelope.id.range(of: #"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$"#, options: .regularExpression) != nil)
    }

    @Test func refusesSixScreenshots() {
        let shots = (0..<6).map { _ in ReportEnvelope.Screenshot(data: Data([1]), mediaType: "image/png", pixelWidth: 1, pixelHeight: 1) }
        #expect(throws: FeedbackError.self) {
            try ReportEnvelope.build(product: "demo", message: "x", client: .init(name: "t", version: "1", kind: .system), screenshots: shots)
        }
    }
}

@Suite struct RelayV2Tests {
    @Test func sendsMultipartToV2WithTheToken() async throws {
        let stub = StubTransport([.init(status: 201, body: #"{"id":"0b9d4c1e-72aa-4f0e-8d3b-5a6c7e8f9012","number":7,"status":"new","statusUrl":"https://feedback.artifact.com/r/0b9d#st_x","deliveries":[{"adapter":"github","state":"delivered","url":"https://github.com/arfct/demo/issues/7"}],"replayed":false}"#)])
        let relay = FeedbackRelay(product: "ignored", baseURL: relayURL, transport: stub)
        let (envelope, parts) = try EnvelopeTests.fixtureInputs()
        let receipt = try await relay.send(envelope, attachments: parts, token: "gho_test")
        #expect(receipt.number == 7)
        #expect(receipt.primaryURL == "https://github.com/arfct/demo/issues/7")
        #expect(receipt.sheetReceipt.issue == "https://github.com/arfct/demo/issues/7")
        let request = try #require(stub.sent.first)
        #expect(request.url?.path == "/v2/reports")
        #expect(request.httpMethod == "POST")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "token gho_test")
        #expect(request.value(forHTTPHeaderField: "Origin") == nil)
        let contentType = try #require(request.value(forHTTPHeaderField: "Content-Type"))
        let boundary = try #require(contentType.components(separatedBy: "boundary=").last)
        let decoded = MultipartForm.decode(try #require(request.httpBody), boundary: boundary)
        #expect(decoded.map(\.name) == ["report", "shot-1"])
        let report = try EnvelopeTests.parse(decoded[0].data)
        #expect((report["context"] as? NSDictionary)?.value(forKeyPath: "surface.bundleId") as? String == "com.example.notes")
    }

    @Test func sendsJSONWhenThereAreNoAttachments() async throws {
        let stub = StubTransport([.init(status: 200, body: #"{"id":"a","replayed":true}"#)])
        let relay = FeedbackRelay(product: "demo", baseURL: relayURL, transport: stub)
        let envelope = ReportEnvelope(product: "demo", message: "Hi", client: .init(name: "t", version: "1", kind: .api))
        let receipt = try await relay.send(envelope, attachments: [])
        #expect(receipt.replayed == true)
        #expect(stub.sent.first?.value(forHTTPHeaderField: "Content-Type") == "application/json")
    }

    @Test func mapsAConflictToRejected() async throws {
        let stub = StubTransport([.init(status: 409, body: #"{"error":"id_conflict","message":"That id was used for a different report."}"#)])
        let relay = FeedbackRelay(product: "demo", baseURL: relayURL, transport: stub)
        let envelope = ReportEnvelope(product: "demo", message: "Hi", client: .init(name: "t", version: "1", kind: .api))
        await #expect(throws: FeedbackError.rejected(status: 409, code: "id_conflict", message: "That id was used for a different report.")) {
            try await relay.send(envelope, attachments: [])
        }
    }

    @Test func resolvesByBundleIdInEitherShape() async throws {
        let stub = StubTransport([
            .init(status: 200, body: #"{"products":[{"name":"demo","repo":"arfct/demo"}]}"#),
            .init(status: 200, body: #"["demo","other"]"#),
        ])
        let relay = FeedbackRelay(product: "demo", baseURL: relayURL, transport: stub)
        let first = try await relay.resolveProducts(bundleId: "com.example.notes", token: "t")
        #expect(first.map(\.name) == ["demo"])
        let second = try await relay.products(token: "t")
        #expect(second.map(\.name) == ["demo", "other"])
        #expect(stub.sent.first?.url?.query == "bundleId=com.example.notes")
        #expect(stub.sent.last?.url?.path == "/v2/products")
    }
}
