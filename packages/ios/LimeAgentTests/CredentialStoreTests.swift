import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Credential stores")
struct CredentialStoreTests {
    private let firstAddress = "http://192.168.1.20:8787"
    private let secondAddress = "http://192.168.1.21:9000"

    private func makeDefaults() -> (UserDefaults, String) {
        let suiteName = "LimeAgentTests.\(UUID().uuidString)"
        return (UserDefaults(suiteName: suiteName)!, suiteName)
    }

    @Test func userDefaultsServerListStorePersistsListActiveAndLast() {
        let (defaults, suiteName) = makeDefaults()
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let store = UserDefaultsServerListStore(defaults: defaults)
        #expect(store.serverAddresses == nil)
        #expect(store.activeAddress == nil)
        #expect(store.lastAddress == nil)

        store.serverAddresses = [firstAddress, secondAddress]
        store.activeAddress = secondAddress
        store.lastAddress = firstAddress

        let reloaded = UserDefaultsServerListStore(defaults: defaults)
        #expect(reloaded.serverAddresses == [firstAddress, secondAddress])
        #expect(reloaded.activeAddress == secondAddress)
        #expect(reloaded.lastAddress == firstAddress)

        reloaded.serverAddresses = []
        reloaded.activeAddress = nil
        reloaded.lastAddress = "  "
        #expect(store.serverAddresses == [])
        #expect(store.activeAddress == nil)
        #expect(store.lastAddress == nil)
    }

    @Test func keychainStoreRoundTripsTokensPerServer() throws {
        let store = KeychainTokenStore(
            service: "com.jiangweiku.lime-agent.tests.\(UUID().uuidString)"
        )
        defer {
            try? store.delete(for: firstAddress)
            try? store.delete(for: secondAddress)
            try? store.deleteLegacyToken()
        }

        #expect(try store.read(for: firstAddress) == nil)
        #expect(try store.read(for: secondAddress) == nil)

        try store.save("first-token", for: firstAddress)
        try store.save("second-token", for: secondAddress)
        #expect(try store.read(for: firstAddress) == "first-token")
        #expect(try store.read(for: secondAddress) == "second-token")

        try store.save("first-updated", for: firstAddress)
        #expect(try store.read(for: firstAddress) == "first-updated")
        #expect(try store.read(for: secondAddress) == "second-token")

        try store.delete(for: firstAddress)
        #expect(try store.read(for: firstAddress) == nil)
        #expect(try store.read(for: secondAddress) == "second-token")
    }

    @Test func keychainStoreLegacyTokenIsSeparateFromServerTokens() throws {
        let store = KeychainTokenStore(
            service: "com.jiangweiku.lime-agent.tests.\(UUID().uuidString)"
        )
        defer {
            try? store.delete(for: firstAddress)
            try? store.deleteLegacyToken()
        }

        try store.saveLegacyToken("legacy-token")
        #expect(try store.readLegacyToken() == "legacy-token")
        #expect(try store.read(for: firstAddress) == nil)

        try store.deleteLegacyToken()
        #expect(try store.readLegacyToken() == nil)
    }

    @Test func migrateLegacyAddressAndTokenCreatesFirstServer() throws {
        let tokenStore = KeychainTokenStore(
            service: "com.jiangweiku.lime-agent.tests.\(UUID().uuidString)"
        )
        defer {
            try? tokenStore.delete(for: firstAddress)
            try? tokenStore.deleteLegacyToken()
        }
        try tokenStore.saveLegacyToken("legacy-token")
        let addressStore = FakeAddressStore(address: " 192.168.1.20:8787/ ")
        let listStore = FakeServerListStore(serverAddresses: nil)

        ServerRegistry.migrateLegacyCredentials(
            tokenStore: tokenStore,
            addressStore: addressStore,
            listStore: listStore
        )

        #expect(try tokenStore.read(for: firstAddress) == "legacy-token")
        #expect(try tokenStore.readLegacyToken() == nil)
        #expect(addressStore.address == nil)
        #expect(listStore.serverAddresses == [firstAddress])
        #expect(listStore.activeAddress == firstAddress)
        #expect(listStore.lastAddress == firstAddress)
    }

    @Test func migrateLegacyAddressOnlyPrefillsWithoutServer() throws {
        let tokenStore = KeychainTokenStore(
            service: "com.jiangweiku.lime-agent.tests.\(UUID().uuidString)"
        )
        let addressStore = FakeAddressStore(address: "http://192.168.1.20:8787")
        let listStore = FakeServerListStore(serverAddresses: nil)

        ServerRegistry.migrateLegacyCredentials(
            tokenStore: tokenStore,
            addressStore: addressStore,
            listStore: listStore
        )

        #expect(listStore.serverAddresses == [])
        #expect(listStore.activeAddress == nil)
        #expect(listStore.lastAddress == firstAddress)
        #expect(addressStore.address == nil)
    }

    @Test func migrateLegacyTokenOnlyDiscardsToken() throws {
        let tokenStore = KeychainTokenStore(
            service: "com.jiangweiku.lime-agent.tests.\(UUID().uuidString)"
        )
        try tokenStore.saveLegacyToken("orphan-token")
        let addressStore = FakeAddressStore(address: nil)
        let listStore = FakeServerListStore(serverAddresses: nil)

        ServerRegistry.migrateLegacyCredentials(
            tokenStore: tokenStore,
            addressStore: addressStore,
            listStore: listStore
        )

        #expect(try tokenStore.readLegacyToken() == nil)
        #expect(listStore.serverAddresses == [])
        #expect(listStore.activeAddress == nil)
        #expect(listStore.lastAddress == nil)
    }

    @Test func migrationSkipsWhenServerListAlreadyExists() throws {
        let tokenStore = KeychainTokenStore(
            service: "com.jiangweiku.lime-agent.tests.\(UUID().uuidString)"
        )
        defer { try? tokenStore.deleteLegacyToken() }
        try tokenStore.saveLegacyToken("legacy-token")
        let addressStore = FakeAddressStore(address: secondAddress)
        let listStore = FakeServerListStore(
            serverAddresses: [firstAddress],
            activeAddress: firstAddress,
            lastAddress: firstAddress
        )

        ServerRegistry.migrateLegacyCredentials(
            tokenStore: tokenStore,
            addressStore: addressStore,
            listStore: listStore
        )

        #expect(listStore.serverAddresses == [firstAddress])
        #expect(listStore.activeAddress == firstAddress)
        #expect(listStore.lastAddress == firstAddress)
        #expect(try tokenStore.read(for: secondAddress) == nil)
    }

    @Test func registryManagesServersTokensAndActiveState() throws {
        let tokenStore = FakeTokenStore(tokens: [
            firstAddress: "token-a",
            secondAddress: "token-b",
        ])
        let listStore = FakeServerListStore(
            serverAddresses: [firstAddress, secondAddress],
            activeAddress: firstAddress,
            lastAddress: firstAddress
        )
        let registry = ServerRegistry(tokenStore: tokenStore, listStore: listStore)

        #expect(registry.servers == [firstAddress, secondAddress])
        #expect(registry.activeServer == firstAddress)
        #expect(registry.lastServerAddress == firstAddress)
        #expect(registry.token(for: firstAddress) == "token-a")
        #expect(registry.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: false),
            SavedServer(address: secondAddress, needsRelogin: false),
        ])

        try registry.save(address: secondAddress, token: "token-b2")
        #expect(registry.servers == [firstAddress, secondAddress])
        #expect(registry.token(for: secondAddress) == "token-b2")
        #expect(listStore.serverAddresses == [firstAddress, secondAddress])
        #expect(listStore.lastAddress == secondAddress)

        registry.clearToken(for: secondAddress)
        #expect(registry.token(for: secondAddress) == nil)
        #expect(registry.servers == [firstAddress, secondAddress])
        #expect(registry.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: false),
            SavedServer(address: secondAddress, needsRelogin: true),
        ])

        registry.setActive(secondAddress)
        #expect(registry.activeServer == secondAddress)
        #expect(listStore.activeAddress == secondAddress)

        registry.removeServer(secondAddress)
        #expect(registry.servers == [firstAddress])
        #expect(registry.activeServer == nil)
        #expect(listStore.serverAddresses == [firstAddress])
        #expect(listStore.activeAddress == nil)
        #expect(tokenStore.tokens[secondAddress] == nil)
        #expect(tokenStore.deleteCalls == [secondAddress, secondAddress])
    }

    @Test func registryLoadsWithoutTokensForSavedServers() {
        let registry = ServerRegistry(
            tokenStore: FakeTokenStore(),
            listStore: FakeServerListStore(
                serverAddresses: [firstAddress, secondAddress],
                activeAddress: nil,
                lastAddress: nil
            )
        )
        #expect(registry.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: true),
            SavedServer(address: secondAddress, needsRelogin: true),
        ])
        #expect(registry.activeServer == nil)
    }
}
