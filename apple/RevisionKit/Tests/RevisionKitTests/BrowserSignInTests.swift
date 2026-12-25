import Foundation
import Testing
@testable import RevisionKit

@Suite struct BrowserSignInTests {
    // The verifier and challenge from RFC 7636, appendix B.
    let request = FeedbackBrowserRequest(app: "com.example.MyApp", verifier: "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")

    @Test func startsWithAChallengeAndALowercaseScheme() {
        let relay = FeedbackRelay(product: "app:com.example.MyApp", baseURL: relayURL, transport: StubTransport([]))
        let items = URLComponents(url: request.startURL(relay), resolvingAgainstBaseURL: false)!.queryItems!
        #expect(items.first { $0.name == "challenge" }?.value == "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM")
        #expect(items.first { $0.name == "return" }?.value == "revision.com.example.myapp://signin")
        #expect(items.first { $0.name == "product" }?.value == "app:com.example.MyApp")
        #expect(FeedbackBrowserRequest.code(in: URL(string: "revision.com.example.myapp://signin?code=a.b")!) == "a.b")
        #expect(FeedbackBrowserRequest(app: "a").verifier != FeedbackBrowserRequest(app: "a").verifier)
    }

    @Test func exchangesTheCodeWithItsVerifier() async throws {
        let stub = StubTransport([.init(status: 200, body: #"{"token":"rvs_x","login":"ada"}"#)])
        let granted = try await FeedbackRelay(product: "p", baseURL: relayURL, transport: stub).exchangeCode("c", verifier: "v")
        #expect(granted.token == "rvs_x")
        #expect(granted.login == "ada")
        #expect(try JSONDecoder().decode([String: String].self, from: #require(stub.sent.first?.httpBody)) == ["code": "c", "verifier": "v"])
    }

    @Test func asksTheRelayFirstAndTakesSilenceAsNo() async {
        let stub = StubTransport([.init(status: 200, body: #"{"appSignIn":true}"#), .init(status: 200, body: "{}"), .init(status: 404, body: "{}")])
        let relay = FeedbackRelay(product: "p", baseURL: relayURL, transport: stub)
        #expect(await relay.offersBrowserSignIn(app: "a"))
        #expect(await !relay.offersBrowserSignIn(app: "a"))
        #expect(await !relay.offersBrowserSignIn(app: "a"))
    }

    @Test func endsOnlyRelaySignIns() async {
        let stub = StubTransport([.init(status: 204, body: "")])
        let relay = FeedbackRelay(product: "p", baseURL: relayURL, transport: stub)
        await relay.endSignIn(token: "gho_x")
        #expect(stub.sent.isEmpty)
        await relay.endSignIn(token: "rvs_x")
        #expect(stub.sent.first?.url?.path == "/v1/auth/signout")
    }
}
