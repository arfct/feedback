import AppKit
import Foundation
import Testing
import Revision

/// The Mac app's side of `npm run test:joint` in extension/: this app's relay client against
/// a real local relay, with the real extension at the other end. That test sets the environment.
@MainActor @Suite(.enabled(if: ProcessInfo.processInfo.environment["JOINT_ROOT"] != nil), .timeLimit(.minutes(2)))
final class JointTests {
    let environment = ProcessInfo.processInfo.environment

    @Test func worksWithTheRelayAndTheExtension() async throws {
        _ = NSApplication.shared
        let root = try #require(environment["JOINT_ROOT"])
        let local = LocalRelay()

        // The extension asks for a capture of a page it can't read.
        var capture: Handoffs.Capture?
        while capture == nil { capture = try await Handoffs.nextCapture(local) }
        #expect(capture?.context?.surface?.kind == .web)

        // The app asks for the page in a browser window, and a click on the extension answers.
        let page = try await Handoffs.context(local, bundleId: "com.google.Chrome", windowTitle: "New animal", capturedAt: Date()) {}
        #expect(page?.url == environment["JOINT_PAGE"])

        // A debug build is matched to its project by its Xcode workspace.
        let app = ReportedApp(bundleId: "com.example.menagerie", name: "Menagerie", bundlePath: environment["JOINT_APP"])
        let found = try #require(await local.find(app: app, origin: nil))
        #expect(found.detected.first?.root == root)
        #expect(found.detected.first?.evidence.first?.signal == "build-path")

        let outbox = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        defer { try? FileManager.default.removeItem(at: outbox) }
        let sender = ReportSender(local: local, outbox: Outbox(folder: outbox)) { RevisionRelay(product: "none", baseURL: URL(string: "https://review.example.com")!, transport: StubProtocol.transport) }
        sender.context = ReportContext(screen: nil, mode: .window)
        let png = try #require(Data(base64Encoded: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/w0kAAAAASUVORK5CYII="))
        _ = try await sender.submit(RevisionSubmission(message: "Sent by the Mac app's client.", comments: [], screenshots: [.init(data: png, mediaType: "image/png", pixelWidth: 1, pixelHeight: 1)], token: nil, app: app, destination: .agent(project: "menagerie", root: root)))
        #expect(sender.outbox.entries.isEmpty)
    }
}
