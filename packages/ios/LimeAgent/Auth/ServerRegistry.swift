import Foundation
import Observation

struct SavedServer: Equatable, Identifiable {
    let address: String
    let needsRelogin: Bool

    var id: String { address }
}

@MainActor
@Observable
final class ServerRegistry {
    private(set) var servers: [String]
    private(set) var activeServer: String?
    private(set) var tokens: [String: String]
    private(set) var lastServerAddress: String?

    private let tokenStore: TokenStore
    private let listStore: ServerListStore

    init(tokenStore: TokenStore, listStore: ServerListStore) {
        self.tokenStore = tokenStore
        self.listStore = listStore

        let storedServers = listStore.serverAddresses ?? []
        self.servers = storedServers
        self.activeServer = listStore.activeAddress
        self.lastServerAddress = listStore.lastAddress

        var loadedTokens: [String: String] = [:]
        for address in storedServers {
            if let token = try? tokenStore.read(for: address), !token.isEmpty {
                loadedTokens[address] = token
            }
        }
        self.tokens = loadedTokens
    }

    var savedServers: [SavedServer] {
        servers.map { address in
            SavedServer(address: address, needsRelogin: tokens[address] == nil)
        }
    }

    func token(for address: String) -> String? {
        tokens[address]
    }

    func save(address: String, token: String) throws {
        try tokenStore.save(token, for: address)
        tokens[address] = token
        if !servers.contains(address) {
            servers.append(address)
            listStore.serverAddresses = servers
        }
        lastServerAddress = address
        listStore.lastAddress = address
    }

    func clearToken(for address: String) {
        try? tokenStore.delete(for: address)
        tokens[address] = nil
    }

    func removeServer(_ address: String) {
        try? tokenStore.delete(for: address)
        tokens[address] = nil
        servers.removeAll { $0 == address }
        listStore.serverAddresses = servers
        if activeServer == address {
            setActive(nil)
        }
    }

    func setActive(_ address: String?) {
        activeServer = address
        listStore.activeAddress = address
    }
}

extension ServerRegistry {
    static func live(defaults: UserDefaults = .standard) -> ServerRegistry {
        let tokenStore = KeychainTokenStore()
        let listStore = UserDefaultsServerListStore(defaults: defaults)
        let legacyAddressStore = UserDefaultsServerAddressStore(defaults: defaults)
        migrateLegacyCredentials(
            tokenStore: tokenStore,
            addressStore: legacyAddressStore,
            listStore: listStore
        )
        return ServerRegistry(tokenStore: tokenStore, listStore: listStore)
    }

    static func migrateLegacyCredentials(
        tokenStore: KeychainTokenStore,
        addressStore: ServerAddressStore,
        listStore: ServerListStore
    ) {
        guard listStore.serverAddresses == nil else { return }

        let legacyAddress = addressStore.address.flatMap(ServerAddress.normalize)
        let legacyToken = try? tokenStore.readLegacyToken()

        if let legacyAddress,
           let legacyToken,
           (try? tokenStore.save(legacyToken, for: legacyAddress)) != nil {
            listStore.serverAddresses = [legacyAddress]
            listStore.activeAddress = legacyAddress
            listStore.lastAddress = legacyAddress
        } else if let legacyAddress {
            listStore.serverAddresses = []
            listStore.lastAddress = legacyAddress
        } else {
            listStore.serverAddresses = []
        }

        try? tokenStore.deleteLegacyToken()
        addressStore.address = nil
    }
}
