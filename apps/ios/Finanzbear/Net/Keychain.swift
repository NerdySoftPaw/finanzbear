import Foundation
import Security

/// The session token in the Keychain (only this device, available after first unlock), in the
/// access group `<Team>.de.finanzbear.shared` so the share extension can use it too.
/// Compiled into the app and into FinanzbearShare.
enum Keychain {
    private static let service = "de.finanzbear.session"

    /// `$(AppIdentifierPrefix)de.finanzbear.shared` from Info.plist (`FinanzbearKeychainGroup`).
    static let group: String? = {
        guard let g = Bundle.main.object(forInfoDictionaryKey: "FinanzbearKeychainGroup") as? String, !g.isEmpty, !g.hasPrefix("$(") else { return nil }
        return g
    }()

    private static func base(_ account: String) -> [String: Any] {
        var q: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: service, kSecAttrAccount as String: account]
        #if os(macOS)
        // The iOS-style keychain (access groups, accessibility classes) instead of the legacy file keychain.
        q[kSecUseDataProtectionKeychain as String] = true
        #endif
        return q
    }

    /// Items written before the shared group existed live in the app's default group:
    /// moved once into the shared group, so nobody is logged out.
    private static let migrated: Bool = {
        guard let group else { return true }
        var q = base("token")
        q[kSecAttrAccessGroup as String] = group
        q[kSecReturnData as String] = true
        var item: CFTypeRef?
        if SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess { return true }
        if let old = read("token", group: nil) { set(old) }
        return true
    }()

    private static func read(_ account: String, group: String?) -> String? {
        var q = base(account)
        if let group { q[kSecAttrAccessGroup as String] = group }
        q[kSecReturnData as String] = true
        var item: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary, &item) == errSecSuccess, let data = item as? Data else { return nil }
        return String(data: data, encoding: .utf8)
    }

    static func get(_ account: String = "token") -> String? {
        _ = migrated
        // Without a group restriction iOS searches every group the process may use.
        return read(account, group: nil)
    }

    static func set(_ value: String, _ account: String = "token") {
        delete(account)
        var q = base(account)
        q[kSecValueData as String] = Data(value.utf8)
        q[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        if let group { q[kSecAttrAccessGroup as String] = group }
        var status = SecItemAdd(q as CFDictionary, nil)
        if status == errSecMissingEntitlement, group != nil {
            // Build without the keychain-sharing entitlement: keep it in the default group.
            q.removeValue(forKey: kSecAttrAccessGroup as String)
            status = SecItemAdd(q as CFDictionary, nil)
        }
        if status != errSecSuccess { print("Keychain: Speichern fehlgeschlagen (\(status))") }
    }

    /// Removes the item from every accessible group (old default group included).
    static func delete(_ account: String = "token") {
        SecItemDelete(base(account) as CFDictionary)
    }
}
