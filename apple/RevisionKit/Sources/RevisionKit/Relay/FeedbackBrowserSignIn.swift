import AuthenticationServices
import CryptoKit
import Foundation

extension FeedbackRelay {
    static var appID: String { Bundle.main.bundleIdentifier ?? "" }
    /// Names the app instead of a product; the relay finds the product that lists it.
    static var productForThisApp: String { "app:\(appID)" }

    /// Whether the relay can sign `app` in through the browser. False from relays that predate it.
    func offersBrowserSignIn(app: String) async -> Bool {
        struct Answer: Decodable { var appSignIn: Bool? }
        var request = URLRequest(url: url("/v1/settings", query: ["product": product, "app": app]))
        request.timeoutInterval = 5
        guard let result = try? await perform(request) else { return false }
        return (try? decode(Answer.self, from: result))?.appSignIn ?? false
    }

    /// `POST /v1/auth/exchange`: the grant for a browser sign-in's code.
    func exchangeCode(_ code: String, verifier: String) async throws(FeedbackError) -> (token: String, login: String?) {
        struct Answer: Decodable { var token: String; var login: String? }
        var request = URLRequest(url: url("/v1/auth/exchange"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONEncoder().encode(["code": code, "verifier": verifier])
        let answer = try decode(Answer.self, from: await perform(request))
        return (answer.token, answer.login)
    }

    /// Ends a browser sign-in at the relay, for every product that shares it. GitHub tokens are left alone.
    func endSignIn(token: String) async {
        guard token.hasPrefix("rvs_") else { return }
        var request = URLRequest(url: url("/v1/auth/signout"))
        request.httpMethod = "POST"
        request.setValue("token \(token)", forHTTPHeaderField: "Authorization")
        _ = try? await perform(request)
    }
}

/// The PKCE pair and URLs of one browser sign-in.
struct FeedbackBrowserRequest {
    let verifier: String
    let app: String

    init(app: String, verifier: String = Self.base64URL(SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) })) {
        self.app = app
        self.verifier = verifier
    }

    var scheme: String { "revision.\(app.lowercased())" }

    func startURL(_ relay: FeedbackRelay) -> URL {
        let challenge = Self.base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
        return relay.url("/v1/auth/start", query: ["product": relay.product, "return": "\(scheme)://signin", "challenge": challenge])
    }

    static func code(in url: URL) -> String? {
        URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first { $0.name == "code" }?.value
    }

    static func base64URL(_ data: Data) -> String {
        data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: "")
    }
}

/// Signs in on the relay's page in the system's browser sheet, which shares Safari's cookies.
/// One sign-in there covers the organization's web pages and apps.
@MainActor
final class FeedbackBrowserSignIn: NSObject, ASWebAuthenticationPresentationContextProviding {
    private var session: ASWebAuthenticationSession?

    func signIn(relay: FeedbackRelay, app: String) async throws -> (token: String, login: String?) {
        let request = FeedbackBrowserRequest(app: app)
        let callback: URL = try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                let session = ASWebAuthenticationSession(url: request.startURL(relay), callbackURLScheme: request.scheme) { @Sendable url, error in
                    if let url {
                        continuation.resume(returning: url)
                    } else if (error as? ASWebAuthenticationSessionError)?.code == .canceledLogin {
                        continuation.resume(throwing: CancellationError())
                    } else {
                        continuation.resume(throwing: FeedbackError.signInFailed("The sign-in page couldn't open."))
                    }
                }
                session.presentationContextProvider = self
                self.session = session
                // A session that can't start still calls its completion handler.
                session.start()
            }
        } onCancel: {
            Task { @MainActor in self.session?.cancel() }
        }
        session = nil
        guard let code = FeedbackBrowserRequest.code(in: callback) else { throw FeedbackError.signInFailed("GitHub sign-in didn't finish.") }
        return try await relay.exchangeCode(code, verifier: request.verifier)
    }

    func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        #if os(iOS)
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        let scene = scenes.first { $0.activationState == .foregroundActive } ?? scenes.first
        return scene?.keyWindow ?? scene.map { ASPresentationAnchor(windowScene: $0) } ?? ASPresentationAnchor()
        #else
        return NSApp.keyWindow ?? NSApp.windows.first ?? ASPresentationAnchor()
        #endif
    }
}
