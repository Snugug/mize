import Foundation
import Security

/// Native Keychain store for Mize secrets (`app.mize.secrets`) and OAuth tokens (`app.mize.oauth.gdrive`).
/// Secrets are NEVER persisted in SQLite.
final class KeychainStore: @unchecked Sendable {
    static let secretsService = "app.mize.secrets"
    static let gdriveOAuthService = "app.mize.oauth.gdrive"

    let service: String

    init(service: String = KeychainStore.secretsService) {
        self.service = service
    }

    func hasSecret(name: String) -> Bool {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: name,
            kSecReturnAttributes as String: false,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        let status = SecItemCopyMatching(query as CFDictionary, nil)
        return status == errSecSuccess
    }

    func getSecret(name: String) -> String? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: name,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne,
        ]
        var result: AnyObject?
        let status = SecItemCopyMatching(query as CFDictionary, &result)
        guard status == errSecSuccess, let data = result as? Data else {
            return nil
        }
        return String(data: data, encoding: .utf8)
    }

    @discardableResult
    func putSecret(name: String, plaintext: String) -> Bool {
        guard let data = plaintext.data(using: .utf8) else {
            return false
        }

        let baseQuery: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: name,
        ]

        let attributesToUpdate: [String: Any] = [
            kSecValueData as String: data,
            kSecAttrAccessible as String: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly,
        ]

        let updateStatus = SecItemUpdate(
            baseQuery as CFDictionary,
            attributesToUpdate as CFDictionary
        )

        if updateStatus == errSecSuccess {
            return true
        }

        if updateStatus == errSecItemNotFound {
            var addQuery = baseQuery
            addQuery[kSecValueData as String] = data
            addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
            let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
            return addStatus == errSecSuccess
        }

        // Fallback: delete and re-add if accessibility metadata differed
        SecItemDelete(baseQuery as CFDictionary)
        var retryQuery = baseQuery
        retryQuery[kSecValueData as String] = data
        retryQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        return SecItemAdd(retryQuery as CFDictionary, nil) == errSecSuccess
    }

    func deleteSecret(name: String) {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: name,
        ]
        SecItemDelete(query as CFDictionary)
    }

    /// Convenience for `db.putSecret` contract returning `{ ok: true } | { ok: false, reason: 'crypto_unavailable' }`.
    func putSecretResult(name: String, plaintext: String) -> [String: Any] {
        if putSecret(name: name, plaintext: plaintext) {
            return ["ok": true]
        }
        return ["ok": false, "reason": "crypto_unavailable"]
    }
}
