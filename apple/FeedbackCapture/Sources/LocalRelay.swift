import Foundation
import Revision

/// The local relay (docs/protocols/local-agent.md), found through the files in `~/.revision`.
/// Every request checks the relay's proof first, so a program that has taken the port gets
/// neither the token nor a report.
struct LocalRelay: Sendable {
    enum Failure: Error, Equatable {
        /// No relay is running, or it can't take a request now. A report waits.
        case unavailable
        /// Something answers on the port without knowing the token. A report waits.
        case unproven
        case refused(status: Int, code: String?, message: String?)

        /// Why a report is waiting. Nil when the relay refused it.
        var waiting: String? {
            switch self {
            case .unavailable: "the local relay isn't running"
            case .unproven: "another program answers on the local relay's port"
            case .refused: nil
            }
        }
    }

    struct Relay: Sendable {
        var url: URL
        var instance: String
        var capabilities: [String]
        fileprivate var token: String
    }

    static let startCommand = "npm run relay:local"

    var home: URL = Self.home
    var transport: any RevisionTransport = URLSessionTransport(session: Self.session)

    /// `REVISION_HOME`, or `~/.revision`. This app only reads it.
    static var home: URL {
        if let path = ProcessInfo.processInfo.environment["REVISION_HOME"], !path.isEmpty { return URL(fileURLWithPath: path, isDirectory: true) }
        return FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent(".revision", isDirectory: true)
    }

    /// No proxy, no cache and no redirect: each could take the token somewhere else.
    static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.connectionProxyDictionary = [:]
        return URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
    }()

    // MARK: Discovery

    private struct State: Decodable { var url: URL; var pid: pid_t }
    private struct WellKnown: Decodable {
        var `protocol`: String
        var instance: String
        var capabilities: [String]
        var proof: String?
    }

    /// Reads the relay's files and checks its proof.
    func connect() async throws(Failure) -> Relay {
        guard let data = try? Data(contentsOf: home.appendingPathComponent("relay.json")),
              let state = try? JSONDecoder().decode(State.self, from: data),
              state.url.scheme == "http", state.url.host() == "127.0.0.1", let port = state.url.port,
              state.pid > 0, kill(state.pid, 0) == 0 || errno == EPERM,
              let token = try? String(contentsOf: home.appendingPathComponent("token"), encoding: .utf8).trimmingCharacters(in: .whitespacesAndNewlines)
        else { throw .unavailable }
        // Only a capture client's local token is ever used here.
        let fields = token.split(separator: "_")
        guard fields.count == 4, fields[0] == "rvl", fields[1] == "c" else { throw .unavailable }
        let nonce = (0..<16).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
        let request = URLRequest(url: Self.url(state.url, "/.well-known/revision-local", ["nonce": nonce, "token": String(fields[2])]), timeoutInterval: 5)
        let answer: Data
        do { (answer, _) = try await transport.send(request) } catch { throw .unavailable }
        guard let known = try? JSONDecoder().decode(WellKnown.self, from: answer), known.protocol == "revision.local/1",
              known.proof == LocalRelayProof.make(token: token, instance: known.instance, port: port, nonce: nonce)
        else { throw .unproven }
        return Relay(url: state.url, instance: known.instance, capabilities: known.capabilities, token: token)
    }

    // MARK: Requests

    func projects(_ relay: Relay) async throws(Failure) -> [LocalProject] {
        struct List: Decodable { var projects: [LocalProject] }
        return try decode(List.self, await call(relay, "GET", "/local/v1/projects")).projects
    }

    /// The projects an app or a page may belong to, strongest first.
    func resolve(_ relay: Relay, _ query: [String: String]) async throws(Failure) -> [LocalProject] {
        struct List: Decodable { var products: [LocalProject] }
        return try decode(List.self, await call(relay, "GET", "/v2/products/resolve", query: query)).products
    }

    func register(_ relay: Relay, root: String) async throws(Failure) -> LocalProject {
        struct Answer: Decodable { var project: LocalProject }
        return try decode(Answer.self, await call(relay, "POST", "/local/v1/projects", json: ["root": root])).project
    }

    /// The send step's local projects. Nil when no relay can be used.
    func find(app: ReportedApp?, origin: String?) async -> LocalAgents.Found? {
        guard let relay = try? await connect(), let projects = try? await projects(relay) else { return nil }
        var query: [String: String] = [:]
        if let origin {
            query["origin"] = origin
        } else if let app, !app.isBrowser {
            query["bundleId"] = app.bundleId
            query["path"] = app.bundlePath
        }
        guard !query.isEmpty else { return .init(projects: projects) }
        return .init(projects: projects, detected: (try? await resolve(relay, query)) ?? [])
    }

    /// Posts a report to the agent working in `root`, registering the folder if nobody has.
    /// Returns the project as it is registered.
    func send(_ envelope: ReportEnvelope, parts: [ReportPart], root: String) async throws(Failure) -> (receipt: ReportReceipt, project: LocalProject) {
        let relay = try await connect()
        let project: LocalProject
        if let known = try await projects(relay).first(where: { $0.root == root }) { project = known } else { project = try await register(relay, root: root) }
        var envelope = envelope
        envelope.product = project.id
        envelope.context?.local?.relay = relay.instance
        guard let form = try? envelope.form(parts: parts) else { throw .refused(status: 0, code: nil, message: "The report could not be encoded.") }
        let receipt = try decode(ReportReceipt.self, await call(relay, "POST", "/v2/reports", body: form.encoded(), type: form.contentType, timeout: 60))
        return (receipt, project)
    }

    /// Tells the agent which issue the same report became.
    func link(id: String, url: String) async throws(Failure) {
        _ = try await call(connect(), "POST", "/v2/reports/\(id)/events", json: ["type": "link", "kind": "issue", "url": url])
    }

    // MARK: Plumbing

    /// - Parameter timeout: Longer than any `wait` the request asks for.
    func call(_ relay: Relay, _ method: String, _ path: String, query: [String: String] = [:], json: [String: any Sendable]? = nil, body: Data? = nil, type: String = "application/json", timeout: TimeInterval = 10) async throws(Failure) -> Data {
        var request = URLRequest(url: Self.url(relay.url, path, query), timeoutInterval: timeout)
        request.httpMethod = method
        request.setValue("Bearer \(relay.token)", forHTTPHeaderField: "Authorization")
        request.httpBody = body ?? json.flatMap { try? JSONSerialization.data(withJSONObject: $0) }
        if request.httpBody != nil { request.setValue(type, forHTTPHeaderField: "Content-Type") }
        let data: Data, response: HTTPURLResponse
        do { (data, response) = try await transport.send(request) } catch { throw .unavailable }
        switch response.statusCode {
        case 200..<300: return data
        case 429, 500...: throw .unavailable
        default:
            struct Refusal: Decodable { var error: String?; var message: String? }
            let refusal = try? JSONDecoder().decode(Refusal.self, from: data)
            throw .refused(status: response.statusCode, code: refusal?.error, message: refusal?.message)
        }
    }

    func decode<T: Decodable>(_ type: T.Type, _ data: Data) throws(Failure) -> T {
        do { return try JSONDecoder().decode(type, from: data) } catch { throw .refused(status: 200, code: nil, message: "The local relay's answer could not be read.") }
    }

    private static func url(_ base: URL, _ path: String, _ query: [String: String]) -> URL {
        var parts = URLComponents(url: base, resolvingAgainstBaseURL: false)!
        parts.path = path
        if !query.isEmpty { parts.queryItems = query.sorted { $0.key < $1.key }.map { URLQueryItem(name: $0.key, value: $0.value) } }
        return parts.url!
    }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}
