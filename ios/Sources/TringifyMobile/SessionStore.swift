import Foundation
#if canImport(Security)
import Security
#endif

/// Where the shopper session token is kept between launches.
public protocol SessionStore: Sendable {
    func load(key: String) -> Data?
    func save(_ data: Data, key: String)
    func remove(key: String)
}

/// Keeps the token in the Keychain (this device only, after first unlock). The default.
public struct KeychainSessionStore: SessionStore {
    public let service: String

    public init(service: String = "com.tringify.mobile.session") {
        self.service = service
    }

    #if canImport(Security)
    private func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: service,
         kSecAttrAccount as String: key]
    }

    public func load(key: String) -> Data? {
        var q = query(key)
        q[kSecReturnData as String] = true
        q[kSecMatchLimit as String] = kSecMatchLimitOne
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess else { return nil }
        return item as? Data
    }

    public func save(_ data: Data, key: String) {
        let q = query(key)
        let update: [String: Any] = [kSecValueData as String: data]
        if SecItemUpdate(q as CFDictionary, update as CFDictionary) == errSecItemNotFound {
            var add = q
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            SecItemAdd(add as CFDictionary, nil)
        }
    }

    public func remove(key: String) {
        SecItemDelete(query(key) as CFDictionary)
    }
    #else
    public func load(key: String) -> Data? { nil }
    public func save(_ data: Data, key: String) {}
    public func remove(key: String) {}
    #endif
}

/// Keeps the token in UserDefaults.
public struct UserDefaultsSessionStore: SessionStore, @unchecked Sendable {
    private let defaults: UserDefaults

    public init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    public func load(key: String) -> Data? { defaults.data(forKey: key) }
    public func save(_ data: Data, key: String) { defaults.set(data, forKey: key) }
    public func remove(key: String) { defaults.removeObject(forKey: key) }
}
