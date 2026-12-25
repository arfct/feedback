import Foundation

/// What the app's Info.plist says about its relay: `RevisionRelay`, the relay's URL, and
/// `RevisionProduct`, which an app needs only when the relay can't tell its product from
/// the bundle ID. There is no default relay.
public struct RevisionConfig: Equatable, Sendable {
    public var relay: URL?
    public var product: String?

    /// The running app's configuration.
    public static var app: RevisionConfig { RevisionConfig(info: Bundle.main.infoDictionary ?? [:]) }

    /// An empty value, as an unset build setting leaves, counts as absent.
    public init(info: [String: Any]) {
        func text(_ key: String) -> String? {
            let value = (info[key] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            return value?.isEmpty == false ? value : nil
        }
        relay = text("RevisionRelay").flatMap(URL.init(string:)).flatMap { url in
            ["http", "https"].contains(url.scheme?.lowercased()) && url.host()?.isEmpty == false ? url : nil
        }
        product = text("RevisionProduct")
    }
}
