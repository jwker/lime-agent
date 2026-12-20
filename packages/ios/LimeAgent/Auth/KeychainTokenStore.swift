import Foundation
import Security

final class KeychainTokenStore: TokenStore {
    private let service: String

    init(service: String = "com.jiangweiku.lime-agent") {
        self.service = service
    }

    private static let legacyAccount = "access-token"
    private static let serverAccountPrefix = "server:"

    private func account(for serverAddress: String) -> String {
        Self.serverAccountPrefix + serverAddress
    }

    private func baseQuery(account: String) -> [String: Any] {
        [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: service,
            kSecAttrAccount as String: account,
        ]
    }

    func read(for serverAddress: String) throws -> String? {
        try read(account: account(for: serverAddress))
    }

    func save(_ token: String, for serverAddress: String) throws {
        try save(token, account: account(for: serverAddress))
    }

    func delete(for serverAddress: String) throws {
        try delete(account: account(for: serverAddress))
    }

    func readLegacyToken() throws -> String? {
        try read(account: Self.legacyAccount)
    }

    func saveLegacyToken(_ token: String) throws {
        try save(token, account: Self.legacyAccount)
    }

    func deleteLegacyToken() throws {
        try delete(account: Self.legacyAccount)
    }

    private func read(account: String) throws -> String? {
        var query = baseQuery(account: account)
        query[kSecReturnData as String] = true
        query[kSecMatchLimit as String] = kSecMatchLimitOne

        var item: CFTypeRef?
        let status = SecItemCopyMatching(query as CFDictionary, &item)
        if status == errSecItemNotFound {
            return nil
        }
        guard status == errSecSuccess else {
            throw TokenStoreError(status: status)
        }
        guard
            let data = item as? Data,
            let token = String(data: data, encoding: .utf8),
            !token.isEmpty
        else {
            return nil
        }
        return token
    }

    private func save(_ token: String, account: String) throws {
        let data = Data(token.utf8)
        let query = baseQuery(account: account)
        let updateStatus = SecItemUpdate(
            query as CFDictionary,
            [kSecValueData as String: data] as CFDictionary
        )
        if updateStatus == errSecSuccess {
            return
        }
        guard updateStatus == errSecItemNotFound else {
            throw TokenStoreError(status: updateStatus)
        }

        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let addStatus = SecItemAdd(addQuery as CFDictionary, nil)
        guard addStatus == errSecSuccess else {
            throw TokenStoreError(status: addStatus)
        }
    }

    private func delete(account: String) throws {
        let status = SecItemDelete(baseQuery(account: account) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else {
            throw TokenStoreError(status: status)
        }
    }
}
