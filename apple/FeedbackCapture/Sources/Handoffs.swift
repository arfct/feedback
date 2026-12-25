import Foundation
import Revision

/// What this app and the browser extension leave for each other at the local relay:
/// a page the extension can't capture, and a page's context this app can't read.
@MainActor
final class Handoffs {
    let relay: LocalRelay
    private var waiting: Task<Void, Never>?
    private var asking: Task<Void, Never>?

    init(relay: LocalRelay) { self.relay = relay }

    struct Capture: Decodable, Sendable {
        var id: String
        var context: ReportEnvelope.Context?
    }

    private struct Request: Decodable {
        var id: String
        var state: String?
        var answer: PageContext?
    }

    /// `{ "handoff": ... }`, or a list of them, or neither when the wait ran out.
    private struct Answer<Handoff: Decodable>: Decodable {
        var handoff: Handoff?
        var handoffs: [Handoff]?
        var first: Handoff? { handoff ?? handoffs?.first }
    }

    // MARK: Captures the extension asks for

    /// Waits for capture requests while the app runs. Without a relay it looks for the relay's file every 10 seconds.
    func start(onCapture: @escaping @MainActor (PageContext?) async -> Void) {
        waiting?.cancel()
        waiting = Task { [relay] in
            while !Task.isCancelled {
                do throws(LocalRelay.Failure) {
                    guard let capture = try await Self.nextCapture(relay) else {
                        try? await Task.sleep(for: .milliseconds(200))
                        continue
                    }
                    await onCapture(capture.context.map { PageContext(context: $0) })
                } catch {
                    try? await Task.sleep(for: .seconds(10))
                }
            }
        }
    }

    /// One wait. The request is taken off the relay before the capture starts, so it runs once.
    static func nextCapture(_ relay: LocalRelay) async throws(LocalRelay.Failure) -> Capture? {
        let found = try await relay.connect()
        guard found.capabilities.contains("handoff") else { throw .unavailable }
        let data = try await relay.call(found, "GET", "/local/v1/handoffs/wait", query: ["kind": "capture", "wait": "25"], timeout: 35)
        guard let capture = (try? JSONDecoder().decode(Answer<Capture>.self, from: data))?.first else { return nil }
        _ = try? await relay.call(found, "DELETE", "/local/v1/handoffs/\(capture.id)")
        return capture
    }

    // MARK: A page's context

    /// Asks the extension about the browser window just captured. `onAsked` runs once the
    /// request waits for a click, `onAnswer` with the page, or nil when none came.
    func ask(bundleId: String, windowTitle: String?, capturedAt: Date, onAsked: @escaping @MainActor () -> Void, onAnswer: @escaping @MainActor (PageContext?) -> Void) {
        withdraw()
        asking = Task { [relay] in
            let answer = try? await Self.context(relay, bundleId: bundleId, windowTitle: windowTitle, capturedAt: capturedAt, onAsked: onAsked)
            if !Task.isCancelled { onAnswer(answer) }
        }
    }

    /// Takes the request back, when its report is sent or closed.
    func withdraw() {
        asking?.cancel()
        asking = nil
    }

    static func context(_ relay: LocalRelay, bundleId: String, windowTitle: String?, capturedAt: Date, onAsked: @MainActor () -> Void) async throws(LocalRelay.Failure) -> PageContext? {
        struct Created: Decodable { var id: String }
        let found = try await relay.connect()
        guard found.capabilities.contains("handoff") else { throw .unavailable }
        var browser = ["bundleId": bundleId]
        browser["windowTitle"] = windowTitle
        let id = try relay.decode(Created.self, await relay.call(found, "POST", "/local/v1/handoffs", json: [
            "kind": "context",
            "from": ["name": ReportSender.clientName, "version": ReportSender.clientVersion, "kind": "system"],
            "browser": browser,
            "capturedAt": capturedAt.formatted(.iso8601),
        ])).id
        let path = "/local/v1/handoffs/\(id)"
        // In its own task, because this one may have been cancelled.
        defer { Task { _ = try? await relay.call(found, "DELETE", path) } }
        onAsked()
        // The relay keeps a request for 10 minutes.
        let end = Date().addingTimeInterval(600)
        while !Task.isCancelled, Date() < end {
            let data = try await relay.call(found, "GET", path, query: ["wait": "25"], timeout: 35)
            let request = (try? JSONDecoder().decode(Answer<Request>.self, from: data))?.first
            if request?.answer != nil || request?.state == "answered" { return request?.answer }
            try? await Task.sleep(for: .milliseconds(200))
        }
        return nil
    }
}
