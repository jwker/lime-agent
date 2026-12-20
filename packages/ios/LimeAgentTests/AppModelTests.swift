import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("AppModel")
struct AppModelTests {
    private let firstAddress = "http://192.168.1.20:8787"
    private let secondAddress = "http://192.168.1.21:9000"

    private func makeApp(
        server: StubServer,
        servers: [String] = [],
        tokens: [String: String] = [:],
        active: String? = nil,
        last: String? = nil
    ) -> (AppModel, FakeTokenStore, FakeServerListStore) {
        let tokenStore = FakeTokenStore(tokens: tokens)
        let listStore = FakeServerListStore(
            serverAddresses: servers,
            activeAddress: active,
            lastAddress: last
        )
        let model = AppModel(
            registry: ServerRegistry(tokenStore: tokenStore, listStore: listStore),
            session: server.makeSession()
        )
        return (model, tokenStore, listStore)
    }

    @Test func noSavedCredentialsStartsAtLogin() {
        let (model, _, _) = makeApp(server: StubServer(json: #"{"ok":true}"#))
        #expect(model.route == .login)
        #expect(model.login.serverAddress.isEmpty)
        #expect(model.login.savedServers.isEmpty)
    }

    @Test func savedTokenAndAddressStartsAtHome() {
        let (model, _, _) = makeApp(
            server: StubServer(json: #"{"ok":true}"#),
            servers: [firstAddress],
            tokens: [firstAddress: "secret-token"],
            active: firstAddress
        )
        #expect(model.route == .home)
        #expect(model.connectedServerAddress == firstAddress)
        #expect(model.registry.activeServer == firstAddress)
        #expect(model.home?.connection.serverAddress == firstAddress)
    }

    @Test func activeServerWithoutTokenStartsAtLoginAndKeepsEntryForRelogin() {
        let (model, _, listStore) = makeApp(
            server: StubServer(json: #"{"ok":true}"#),
            servers: [firstAddress],
            active: firstAddress,
            last: firstAddress
        )
        #expect(model.route == .login)
        #expect(model.registry.activeServer == nil)
        #expect(listStore.activeAddress == nil)
        #expect(model.registry.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: true),
        ])
        #expect(model.login.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: true),
        ])
        #expect(model.login.serverAddress == firstAddress)
    }

    @Test func savedServersWithoutActiveStartAtLogin() {
        let (model, _, _) = makeApp(
            server: StubServer(json: #"{"ok":true}"#),
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"],
            last: firstAddress
        )
        #expect(model.route == .login)
        #expect(model.registry.activeServer == nil)
        #expect(model.login.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: false),
            SavedServer(address: secondAddress, needsRelogin: false),
        ])
        #expect(model.login.serverAddress == firstAddress)
    }

    @Test func successfulLoginSavesServerAndRoutesHome() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, listStore) = makeApp(server: server)
        #expect(model.route == .login)

        model.login.serverAddress = "192.168.1.20:8787"
        model.login.token = "secret-token"
        await model.login.submit()

        #expect(model.route == .home)
        #expect(tokenStore.tokens[firstAddress] == "secret-token")
        #expect(listStore.serverAddresses == [firstAddress])
        #expect(listStore.activeAddress == firstAddress)
        #expect(listStore.lastAddress == firstAddress)
        #expect(model.registry.servers == [firstAddress])
        #expect(model.registry.token(for: firstAddress) == "secret-token")
        #expect(model.connectedServerAddress == firstAddress)
        #expect(model.home?.connection.serverAddress == firstAddress)
        #expect(model.home?.connection.state == .connected)
    }

    @Test func failedLoginStaysAtLogin() async {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌无效"}}"#,
            status: 401
        )
        let (model, tokenStore, listStore) = makeApp(server: server)
        model.login.serverAddress = "192.168.1.20:8787"
        model.login.token = "bad-token"

        await model.login.submit()

        #expect(model.route == .login)
        #expect(model.login.errorMessage == "令牌无效")
        #expect(tokenStore.tokens.isEmpty)
        #expect(listStore.serverAddresses == [])
        #expect(listStore.activeAddress == nil)
    }

    @Test func logoutRemovesOnlyCurrentServerAndPrefillsItsAddress() {
        let (model, tokenStore, listStore) = makeApp(
            server: StubServer(json: #"{"ok":true}"#),
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"],
            active: secondAddress,
            last: secondAddress
        )
        let home = model.home
        #expect(home != nil)

        home?.logout()

        #expect(model.route == .login)
        #expect(model.home == nil)
        #expect(model.registry.servers == [firstAddress])
        #expect(model.registry.token(for: firstAddress) == "token-a")
        #expect(model.registry.token(for: secondAddress) == nil)
        #expect(tokenStore.tokens[secondAddress] == nil)
        #expect(listStore.activeAddress == nil)
        #expect(model.login.serverAddress == secondAddress)
        #expect(model.login.noticeMessage == nil)
        #expect(model.login.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: false),
        ])
    }

    @Test func tokenInvalidKeepsCurrentServerForReloginAndKeepsOthers() async {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌已失效"}}"#,
            status: 401
        )
        let (model, tokenStore, listStore) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"],
            active: secondAddress,
            last: secondAddress
        )
        let home = try? #require(model.home)

        await home?.sessionList.load()

        #expect(model.route == .login)
        #expect(model.home == nil)
        #expect(model.registry.servers == [firstAddress, secondAddress])
        #expect(model.registry.token(for: firstAddress) == "token-a")
        #expect(model.registry.token(for: secondAddress) == nil)
        #expect(tokenStore.tokens[secondAddress] == nil)
        #expect(listStore.activeAddress == nil)
        #expect(model.login.noticeMessage == "登录已失效，请重新输入访问令牌。")
        #expect(model.login.serverAddress == secondAddress)
        #expect(model.login.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: false),
            SavedServer(address: secondAddress, needsRelogin: true),
        ])
    }
}
