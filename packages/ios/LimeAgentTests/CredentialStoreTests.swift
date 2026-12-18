import Foundation
import Testing
@testable import LimeAgent

@Suite("Credential stores")
struct CredentialStoreTests {
    @Test func userDefaultsStorePersistsAndClearsAddress() {
        let suiteName = "LimeAgentTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suiteName)!
        defer { defaults.removePersistentDomain(forName: suiteName) }

        let store = UserDefaultsServerAddressStore(defaults: defaults)
        #expect(store.address == nil)

        store.address = "http://192.168.1.20:8787"
        let reloaded = UserDefaultsServerAddressStore(defaults: defaults)
        #expect(reloaded.address == "http://192.168.1.20:8787")

        reloaded.address = nil
        #expect(store.address == nil)
        #expect(reloaded.address == nil)
    }

    @Test func keychainStoreRoundTripsToken() throws {
        let store = KeychainTokenStore(
            service: "com.jiangweiku.lime-agent.tests.\(UUID().uuidString)",
            account: "access-token"
        )
        defer { try? store.delete() }

        #expect(try store.read() == nil)
        try store.save("first-token")
        #expect(try store.read() == "first-token")
        try store.save("second-token")
        #expect(try store.read() == "second-token")
        try store.delete()
        #expect(try store.read() == nil)
    }
}
