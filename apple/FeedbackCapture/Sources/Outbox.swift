import Foundation
import Revision

/// Reports that could not be delivered yet, in files only this person can read. Each keeps
/// its id, so a send that did arrive is not stored twice. No token is written here.
@MainActor
final class Outbox {
    struct Entry: Codable, Sendable {
        var envelope: ReportEnvelope
        /// The project's folder, for the local relay. Nil for the hosted one.
        var root: String?
        /// The hosted relay it was meant for.
        var relay: URL?
        /// The issue the same report became, to tell the agent once it has the report.
        var link: String?
        /// Why a relay refused it. It is then sent again only when the person asks.
        var problem: String?

        var isLocal: Bool { root != nil }
        var key: String { "\(envelope.id).\(isLocal ? "agent" : "hosted")" }
    }

    let folder: URL

    init(folder: URL) { self.folder = folder }

    static var standard: URL {
        URL.applicationSupportDirectory.appendingPathComponent("com.artifact.feedback.capture/Outbox", isDirectory: true)
    }

    /// Oldest first.
    var entries: [Entry] {
        ((try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [])
            .compactMap { try? ReportEnvelope.decoder.decode(Entry.self, from: Data(contentsOf: $0.appendingPathComponent("entry.json"))) }
            .sorted { $0.envelope.createdAt < $1.envelope.createdAt }
    }

    func entry(_ key: String) -> Entry? { entries.first { $0.key == key } }

    /// The images are written first: a folder without `entry.json` is not an entry.
    func add(_ entry: Entry, parts: [ReportPart]) throws {
        let own = url(entry)
        try FileManager.default.createDirectory(at: own, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        for part in parts { try write(part.data, to: own.appendingPathComponent(part.id)) }
        try update(entry)
    }

    func update(_ entry: Entry) throws {
        try write(ReportEnvelope.encoder.encode(entry), to: url(entry).appendingPathComponent("entry.json"))
    }

    func parts(_ entry: Entry) throws -> [ReportPart] {
        try (entry.envelope.attachments ?? []).map {
            ReportPart(id: $0.id, mediaType: $0.mediaType, data: try Data(contentsOf: url(entry).appendingPathComponent($0.id)))
        }
    }

    func remove(_ entry: Entry) { try? FileManager.default.removeItem(at: url(entry)) }

    private func url(_ entry: Entry) -> URL { folder.appendingPathComponent(entry.key, isDirectory: true) }

    private func write(_ data: Data, to url: URL) throws {
        try data.write(to: url, options: .atomic)
        try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
    }
}
