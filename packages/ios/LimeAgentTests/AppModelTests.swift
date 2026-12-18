import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("AppModel")
struct AppModelTests {


    @Test func noSavedCredentialsStartsAtLogin() {
        let model = AppModel(
            tokenStore: FakeTokenStore(),
            addressStore: FakeAddressStore(),
            session: StubServer(json: #"{"ok":true}"#).makeSession()
        )
        #expect(model.route == .login)
    }

    @Test func savedTokenAndAddressStartsAtHome() {
        let model = AppModel(
            tokenStore: FakeTokenStore(stored: "secret-token"),
            addressStore: FakeAddressStore(address: "http://192.168.1.20:8787"),
            session: StubServer(json: #"{"ok":true}"#).makeSession()
        )
        #expect(model.route == .home)
        #expect(model.connectedServerAddress == "http://192.168.1.20:8787")
    }

    @Test func tokenWithoutAddressStartsAtLogin() {
        let model = AppModel(
            tokenStore: FakeTokenStore(stored: "secret-token"),
            addressStore: FakeAddressStore(),
            session: StubServer(json: #"{"ok":true}"#).makeSession()
        )
        #expect(model.route == .login)
    }

    @Test func addressWithoutTokenStartsAtLogin() {
        let model = AppModel(
            tokenStore: FakeTokenStore(),
            addressStore: FakeAddressStore(address: "http://192.168.1.20:8787"),
            session: StubServer(json: #"{"ok":true}"#).makeSession()
        )
        #expect(model.route == .login)
    }

    @Test func emptyStoredTokenStartsAtLogin() {
        let model = AppModel(
            tokenStore: FakeTokenStore(stored: ""),
            addressStore: FakeAddressStore(address: "http://192.168.1.20:8787"),
            session: StubServer(json: #"{"ok":true}"#).makeSession()
        )
        #expect(model.route == .login)
    }

    @Test func successfulLoginRoutesHomeAndPersists() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let tokenStore = FakeTokenStore()
        let addressStore = FakeAddressStore()
        let model = AppModel(
            tokenStore: tokenStore,
            addressStore: addressStore,
            session: server.makeSession()
        )
        #expect(model.route == .login)

        model.login.serverAddress = "192.168.1.20:8787"
        model.login.token = "secret-token"
        await model.login.submit()

        #expect(model.route == .home)
        #expect(tokenStore.stored == "secret-token")
        #expect(addressStore.address == "http://192.168.1.20:8787")
        #expect(model.connectedServerAddress == "http://192.168.1.20:8787")
        #expect(model.home?.connection.serverAddress == "http://192.168.1.20:8787")
        #expect(model.home?.connection.state == .connected)
    }

    @Test func failedLoginStaysAtLogin() async {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌无效"}}"#,
            status: 401
        )
        let tokenStore = FakeTokenStore()
        let addressStore = FakeAddressStore()
        let model = AppModel(
            tokenStore: tokenStore,
            addressStore: addressStore,
            session: server.makeSession()
        )
        model.login.serverAddress = "192.168.1.20:8787"
        model.login.token = "bad-token"

        await model.login.submit()

        #expect(model.route == .login)
        #expect(model.login.errorMessage == "令牌无效")
        #expect(tokenStore.stored == nil)
        #expect(addressStore.address == nil)
    }
}
