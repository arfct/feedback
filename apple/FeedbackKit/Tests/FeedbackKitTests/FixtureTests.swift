import Foundation
import Testing
@testable import FeedbackKit

/// The repo's fixtures/, shared with the Worker's Vitest suite (test/fixtures.test.ts).
enum Fixtures {
    static let root: URL = {
        var url = URL(fileURLWithPath: #filePath)
        // Tests/FeedbackKitTests/Fixtures.swift -> FeedbackKit -> apple -> repo root
        for _ in 0..<5 { url.deleteLastPathComponent() }
        return url.appendingPathComponent("fixtures")
    }()

    static func json(_ name: String) throws -> [String: Any] {
        let data = try Data(contentsOf: root.appendingPathComponent(name))
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    /// Expands `{ repeat, count }` texts and a set's `count`, as the Vitest side does.
    static func expand(_ set: [String: Any]) -> Any? {
        guard let pins = set["pins"] as? [Any] else { return set["pins"] }
        let expanded: [Any] = pins.map { pin in
            guard var object = pin as? [String: Any] else { return pin }
            if let text = object["text"] as? [String: Any], let repeated = text["repeat"] as? String, let count = text["count"] as? Int {
                object["text"] = String(repeating: repeated, count: count)
            }
            return object
        }
        if let count = set["count"] as? Int { return Array(repeating: expanded[0], count: count) }
        return expanded
    }
}

@Suite("fixtures/meta.json")
struct MetaFixtureTests {
    @Test func everyVectorKeepsWhatTheRelayKeeps() throws {
        let vectors = try #require(try Fixtures.json("meta.json")["vectors"] as? [[String: Any]])
        #expect(vectors.count >= 10)
        for vector in vectors {
            let raw = vector["raw"] as? String
            let kept = try #require(vector["kept"] as? [String: String])
            #expect(FeedbackMeta.parse(raw) == kept, "\(vector["name"] ?? "")")
        }
    }

    @Test func whatFeedbackKitSendsSurvivesTheRelay() throws {
        let vectors = try #require(try Fixtures.json("meta.json")["vectors"] as? [[String: Any]])
        for vector in vectors {
            let kept = FeedbackMeta.parse(vector["raw"] as? String)
            // Sending the kept values again changes nothing: the client already applies the rules.
            let meta = FeedbackMeta(kept)
            #expect(FeedbackMeta.parse(meta.json) == kept, "\(vector["name"] ?? "")")
            #expect(meta.values == kept)
        }
    }
}

@Suite("fixtures/title.json")
struct TitleFixtureTests {
    @Test func titlesMatch() throws {
        let vectors = try #require(try Fixtures.json("title.json")["vectors"] as? [[String: Any]])
        for vector in vectors {
            let title = FeedbackTitle.make(
                message: vector["message"] as? String ?? "",
                platform: vector["platform"] as? String,
                product: vector["product"] as? String ?? ""
            )
            #expect(title == vector["title"] as? String, "\(vector["name"] ?? "")")
        }
    }
}

@Suite("fixtures/pins.json")
struct PinsFixtureTests {
    @Test func acceptsWhatTheRelayAccepts() throws {
        let sets = try #require(try Fixtures.json("pins.json")["accept"] as? [[String: Any]])
        for set in sets {
            let parsed = CommentRules.parse(Fixtures.expand(set))
            #expect(parsed != nil, "\(set["name"] ?? "")")
            if let expected = set["parsed"] {
                let data = try JSONSerialization.data(withJSONObject: expected)
                #expect(parsed == (try JSONDecoder().decode([FeedbackComment].self, from: data)), "\(set["name"] ?? "")")
            }
        }
    }

    @Test func rejectsWhatTheRelayRejects() throws {
        let sets = try #require(try Fixtures.json("pins.json")["reject"] as? [[String: Any]])
        #expect(sets.count >= 10)
        for set in sets {
            #expect(CommentRules.parse(Fixtures.expand(set)) == nil, "\(set["name"] ?? "")")
        }
    }

    @Test func theEncodedPinsFieldParsesBackUnchanged() throws {
        let sets = try #require(try Fixtures.json("pins.json")["accept"] as? [[String: Any]])
        for set in sets {
            let comments = try #require(CommentRules.parse(Fixtures.expand(set)))
            let field = CommentRules.json(comments)
            let reparsed = CommentRules.parse(try JSONSerialization.jsonObject(with: Data(field.utf8)))
            #expect(reparsed == comments)
        }
    }
}

@Suite("fixtures/report.json")
struct ReportFixtureTests {
    @Test func encodesTheFormTheWorkerFiles() throws {
        let fixture = try Fixtures.json("report.json")
        let pinsData = try JSONSerialization.data(withJSONObject: try #require(fixture["pins"]))
        let comments = try JSONDecoder().decode([FeedbackComment].self, from: pinsData)
        let metaObject = try #require(fixture["meta"] as? [String: Any])
        let meta = FeedbackMeta(FeedbackMeta.parse(String(decoding: try JSONSerialization.data(withJSONObject: metaObject), as: UTF8.self)))
        let png = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3])
        let report = FeedbackReport(
            message: try #require(fixture["message"] as? String),
            comments: comments,
            review: true,
            image: .init(data: png, mimeType: "image/png"),
            meta: meta
        )
        let product = try #require(fixture["product"] as? String)
        let form = try report.form(product: product, boundary: "B")
        let parts = MultipartForm.decode(form.encoded(), boundary: "B")
        let fields = Dictionary(uniqueKeysWithValues: parts.map { ($0.name, $0) })
        #expect(parts.map(\.name) == ["product", "message", "meta", "review", "pins", "image"])
        #expect(String(decoding: try #require(fields["product"]).data, as: UTF8.self) == product)
        #expect(String(decoding: try #require(fields["review"]).data, as: UTF8.self) == "1")
        let sentPins = try JSONSerialization.jsonObject(with: try #require(fields["pins"]).data)
        #expect(CommentRules.parse(sentPins) == comments)
        let sentMeta = String(decoding: try #require(fields["meta"]).data, as: UTF8.self)
        #expect(FeedbackMeta.parse(sentMeta)["uptime"] == "184")
        #expect(FeedbackMeta.parse(sentMeta) == meta.values)
        #expect(fields["image"]?.contentType == "image/png")
        #expect(fields["image"]?.filename == "screenshot.png")
        #expect(fields["image"]?.data == png)
        let expect = try #require(fixture["expect"] as? [String: Any])
        #expect(FeedbackTitle.make(message: report.message, platform: meta["platform"], product: product) == expect["title"] as? String)
    }
}

@Suite("fixtures/inbox-receipt.json")
struct InboxReceiptFixtureTests {
    @Test func decodesWithoutAnIssue() throws {
        let fixture = try Fixtures.json("inbox-receipt.json")
        let body = try JSONSerialization.data(withJSONObject: try #require(fixture["body"]))
        let receipt = try JSONDecoder().decode(FeedbackReceipt.self, from: body)
        let expect = try #require(fixture["expect"] as? [String: Any])
        #expect(receipt.isInbox == (expect["inbox"] as? Bool))
        #expect(receipt.number == (expect["number"] as? Int))
        #expect(expect["issue"] is NSNull)
        #expect(receipt.issue == nil)
        #expect(receipt.entry == "0b9f6f3e-6d0a-4c51-9a55-2d5f8f1c7a10")
        #expect(!receipt.isLocal)
        #expect(FeedbackCopy.inboxSent(number: receipt.number, signedIn: false) == "Report 12.")
        #expect(FeedbackCopy.inboxSent(number: receipt.number, signedIn: true) == "Report 12. If it becomes an issue, you are mentioned there.")
    }

    @Test func theRelayClientReturnsIt() async throws {
        let fixture = try Fixtures.json("inbox-receipt.json")
        let body = try JSONSerialization.data(withJSONObject: try #require(fixture["body"]))
        let stub = StubTransport([.init(status: 201, body: String(decoding: body, as: UTF8.self))])
        let relay = FeedbackRelay(product: "demo", baseURL: relayURL, transport: stub)
        let receipt = try await relay.send(FeedbackReport(message: "The sort menu doesn't open"))
        #expect(receipt.isInbox)
        #expect(receipt.issue == nil)
        #expect(receipt.number == 12)
    }
}
