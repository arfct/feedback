import Foundation

/// Sends a request and returns the body and response; URLSession in the app, a stub in tests.
public protocol FeedbackTransport: Sendable {
    func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse)
}

public struct URLSessionTransport: FeedbackTransport {
    let session: URLSession
    public init(session: URLSession = .shared) { self.session = session }

    public func send(_ request: URLRequest) async throws -> (Data, HTTPURLResponse) {
        let (data, response) = try await session.data(for: request)
        guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
        return (data, http)
    }
}

/// The relay's HTTP API for one product. Native apps send no `Origin`, which the relay accepts.
public struct FeedbackRelay: Sendable {
    public static let defaultURL = URL(string: "https://feedback.artifact.com")!

    public let baseURL: URL
    public let product: String
    let transport: any FeedbackTransport

    public init(product: String, baseURL: URL = FeedbackRelay.defaultURL, transport: any FeedbackTransport = URLSessionTransport()) {
        self.product = product
        self.baseURL = baseURL
        self.transport = transport
    }

    /// `GET /v1/settings?product=`: pins or markup.
    public func settings() async throws(FeedbackError) -> FeedbackSettings {
        var request = URLRequest(url: url("/v1/settings", query: ["product": product]))
        request.timeoutInterval = 5
        return try decode(FeedbackSettings.self, from: await perform(request))
    }

    /// `POST /v1/reports`. A `401` throws `.invalidToken`; the caller signs out.
    public func send(_ report: FeedbackReport, token: String? = nil) async throws(FeedbackError) -> FeedbackReceipt {
        let form = try report.form(product: product)
        var request = URLRequest(url: url("/v1/reports"))
        request.httpMethod = "POST"
        request.setValue(form.contentType, forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        if let token { request.setValue("token \(token)", forHTTPHeaderField: "Authorization") }
        request.httpBody = form.encoded()
        request.timeoutInterval = 60
        return try decode(FeedbackReceipt.self, from: await perform(request))
    }

    /// `POST /v1/auth/device`: the code the tester enters at github.com/login/device.
    public func startDeviceFlow() async throws(FeedbackError) -> FeedbackDeviceCode {
        var request = URLRequest(url: url("/v1/auth/device"))
        request.httpMethod = "POST"
        let (data, _) = try await perform(request)
        if let code = try? JSONDecoder().decode(FeedbackDeviceCode.self, from: data) { return code }
        throw .signInFailed(Self.githubError(data) ?? "GitHub sign-in isn't available right now.")
    }

    /// `POST /v1/auth/device/poll` with `{ device_code }`, once.
    public func pollDeviceFlow(deviceCode: String) async throws(FeedbackError) -> FeedbackDevicePoll {
        var request = URLRequest(url: url("/v1/auth/device/poll"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = try? JSONSerialization.data(withJSONObject: ["device_code": deviceCode])
        // GitHub answers pending polls with 200 or 400 depending on the endpoint's mood; read the body either way.
        let (data, response) = try await exchange(request)
        let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
        if let token = object["access_token"] as? String, !token.isEmpty { return .token(token) }
        switch object["error"] as? String {
        case "authorization_pending": return .pending
        case "slow_down": return .slowDown(interval: (object["interval"] as? NSNumber)?.intValue)
        case "expired_token": return .expired
        case "access_denied": return .denied
        default:
            throw Self.error(status: response.statusCode, data: data, headers: response)
        }
    }

    /// `GET /v1/whoami?product=` with the token.
    public func whoami(token: String) async throws(FeedbackError) -> FeedbackIdentity {
        var request = URLRequest(url: url("/v1/whoami", query: ["product": product]))
        request.setValue("token \(token)", forHTTPHeaderField: "Authorization")
        return try decode(FeedbackIdentity.self, from: await perform(request))
    }

    // MARK: - Plumbing

    func url(_ path: String, query: [String: String] = [:]) -> URL {
        var components = URLComponents(url: baseURL, resolvingAgainstBaseURL: false)!
        components.path = (components.path.hasSuffix("/") ? String(components.path.dropLast()) : components.path) + path
        if !query.isEmpty { components.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        return components.url!
    }

    func exchange(_ request: URLRequest) async throws(FeedbackError) -> (Data, HTTPURLResponse) {
        do {
            return try await transport.send(request)
        } catch let error as FeedbackError {
            throw error
        } catch {
            throw .network(error.localizedDescription)
        }
    }

    func perform(_ request: URLRequest) async throws(FeedbackError) -> (Data, HTTPURLResponse) {
        let (data, response) = try await exchange(request)
        guard (200..<300).contains(response.statusCode) else {
            throw Self.error(status: response.statusCode, data: data, headers: response)
        }
        return (data, response)
    }

    func decode<T: Decodable>(_ type: T.Type, from result: (Data, HTTPURLResponse)) throws(FeedbackError) -> T {
        do {
            return try JSONDecoder().decode(type, from: result.0)
        } catch {
            throw .badResponse(status: result.1.statusCode)
        }
    }

    /// Maps the relay's `{ error, message }` answers.
    static func error(status: Int, data: Data, headers: HTTPURLResponse) -> FeedbackError {
        let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        let code = object?["error"] as? String
        let message = object?["message"] as? String
        switch status {
        case 401 where code == "invalid_token" || code == "no_token": return .invalidToken
        case 429:
            let retry = (headers.value(forHTTPHeaderField: "Retry-After")).flatMap { Int($0.trimmingCharacters(in: .whitespaces)) }
            return .rateLimited(retryAfter: retry)
        default:
            if object == nil { return .badResponse(status: status) }
            return .rejected(status: status, code: code, message: message)
        }
    }

    static func githubError(_ data: Data) -> String? {
        let object = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        return (object?["error_description"] as? String) ?? (object?["message"] as? String)
    }
}
