import Foundation
import Security

/// Where the sender's GitHub token and login are kept.
public protocol FeedbackTokenStore: Sendable {
    func token() -> String?
    func login() -> String?
    func save(token: String, login: String?)
    func clear()
}

/// The token in the Keychain, scoped to the relay's host, readable after the
/// first unlock and never synced off the device. The login is not secret and
/// lives beside it in the same item's label.
public struct KeychainTokenStore: FeedbackTokenStore {
    let service: String
    let account = "github-token"

    public init(relay: URL) {
        service = "com.artifact.feedback.token.\(relay.host ?? "relay")\(relay.port.map { ":\($0)" } ?? "")"
    }

    var query: [String: Any] {
        [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
    }

    public func token() -> String? {
        item()?.token
    }

    public func login() -> String? {
        item()?.login
    }

    func item() -> (token: String, login: String?)? {
        var q = query
        q[kSecReturnData as String] = true
        q[kSecReturnAttributes as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &result) == errSecSuccess,
              let attributes = result as? [String: Any],
              let data = attributes[kSecValueData as String] as? Data,
              let token = String(data: data, encoding: .utf8), !token.isEmpty
        else { return nil }
        let label = attributes[kSecAttrLabel as String] as? String
        return (token, label?.isEmpty == false ? label : nil)
    }

    public func save(token: String, login: String?) {
        clear()
        var q = query
        q[kSecValueData as String] = Data(token.utf8)
        q[kSecAttrLabel as String] = login ?? ""
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }

    public func clear() {
        SecItemDelete(query as CFDictionary)
    }
}

/// A store that forgets on relaunch, for tests and previews.
public final class MemoryTokenStore: FeedbackTokenStore, @unchecked Sendable {
    private let lock = NSLock()
    private var value: (token: String, login: String?)?

    public init(token: String? = nil, login: String? = nil) {
        if let token { value = (token, login) }
    }

    public func token() -> String? { lock.withLock { value?.token } }
    public func login() -> String? { lock.withLock { value?.login } }
    public func save(token: String, login: String?) { lock.withLock { value = (token, login) } }
    public func clear() { lock.withLock { value = nil } }
}
