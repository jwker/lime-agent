import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Session shell, settings and logout")
struct SessionShellTests {
    private let oldAddress = "http://192.168.1.20:8787"
    private let networkMessage = "无法连接服务器，请确认 lime serve 正在运行。"
    private let expiredNotice = "登录已失效，请重新输入访问令牌。"

    private func makeLoggedInApp(
        server: StubServer,
        tokenStore: FakeTokenStore = FakeTokenStore(stored: "secret-token"),
        addressStore: FakeAddressStore? = nil
    ) -> AppModel {
        let addressStore = addressStore ?? FakeAddressStore(address: oldAddress)
        return AppModel(
            tokenStore: tokenStore,
            addressStore: addressStore,
            session: server.makeSession()
        )
    }

    private func waitUntil(_ condition: @MainActor () -> Bool) async {
        for _ in 0..<1000 {
            if condition() { return }
            await Task.yield()
        }
        Issue.record("Condition was not satisfied")
    }

    @Test func savedCredentialsBuildHomeShellWithSettingsAndVersionData() throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let app = makeLoggedInApp(server: server)
        let home = try #require(app.home)

        #expect(app.route == .home)
        #expect(home.selectedTab == .sessions)
        #expect(home.connection.serverAddress == oldAddress)
        #expect(home.connection.state == .connected)
        #expect(home.isSettingsPresented == false)
        #expect(home.settings.serverAddressDraft == oldAddress)
        #expect(home.settings.connectionTitle == "已连接")
        #expect(home.settings.connectionDetail == "lime serve · 令牌验证通过")
        #expect(home.settings.versionText == "Lime Agent 1.0.0（1）· 需要 iOS 26 或更高版本")

        home.openSettings()
        #expect(home.isSettingsPresented == true)
    }

    @Test func settingsReverifyCallsVerifyWithCurrentTokenAndReportsSuccess() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let app = makeLoggedInApp(server: server)
        let home = try #require(app.home)

        await home.settings.reverify()

        let request = try #require(server.requests.first)
        #expect(server.requests.count == 1)
        #expect(request.url?.absoluteString == "\(oldAddress)/api/auth/verify")
        #expect(request.httpMethod == "GET")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(home.settings.statusMessage == "验证成功，连接正常。")
        #expect(home.settings.errorMessage == nil)
        #expect(home.settings.isVerifying == false)
        #expect(home.connection.state == .connected)
    }

    @Test func settingsReverifyNetworkFailureShowsErrorAndMarksConnectionUnreachable() async throws {
        let server = StubServer(outcome: .failure(URLError(.cannotConnectToHost)))
        let app = makeLoggedInApp(server: server)
        let home = try #require(app.home)

        await home.settings.reverify()

        #expect(home.settings.errorMessage == networkMessage)
        #expect(home.settings.statusMessage == nil)
        #expect(home.connection.state == .unreachable(message: networkMessage))
        #expect(home.settings.connectionTitle == "无法连接")
        #expect(home.settings.connectionDetail == networkMessage)
    }

    @Test func settingsReverifyServerErrorShowsMessageAndHintWithoutLoggingOut() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"INTERNAL","message":"服务器暂时不可用","hint":"请稍后重试"}}"#,
            status: 503
        )
        let app = makeLoggedInApp(server: server)
        let home = try #require(app.home)

        await home.settings.reverify()

        #expect(app.route == .home)
        #expect(home.settings.errorMessage == "服务器暂时不可用")
        #expect(home.settings.errorHint == "请稍后重试")
        #expect(home.settings.statusMessage == nil)
        #expect(home.connection.state == .connected)
    }

    @Test func retryConnectionRecoversFromUnreachableState() async throws {
        let server = StubServer(outcome: .failure(URLError(.timedOut)))
        let app = makeLoggedInApp(server: server)
        let home = try #require(app.home)

        await home.settings.reverify()
        #expect(home.connection.state == .unreachable(message: networkMessage))

        server.setOutcome(.json(#"{"ok":true}"#))
        await home.retryConnection()

        #expect(home.connection.state == .connected)
        #expect(server.requests.count == 2)
        #expect(server.requests.last?.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
    }

    @Test func retryConnectionSurfacesServerErrorFromUnreachableState() async throws {
        let server = StubServer(outcome: .failure(URLError(.cannotConnectToHost)))
        let app = makeLoggedInApp(server: server)
        let home = try #require(app.home)

        await home.settings.reverify()
        #expect(home.connection.state == .unreachable(message: networkMessage))

        server.setOutcome(.json(
            #"{"error":{"code":"INTERNAL","message":"服务器暂时不可用","hint":"请稍后重试"}}"#,
            status: 503
        ))
        await home.retryConnection()

        #expect(home.connection.state == .unreachable(message: "服务器暂时不可用"))
        #expect(home.settings.connectionDetail == "服务器暂时不可用")
        #expect(server.requests.count == 2)
    }

    @Test func saveAddressVerifiesCandidateBeforeUpdatingStoredAddress() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let tokenStore = FakeTokenStore(stored: "secret-token")
        let addressStore = FakeAddressStore(address: oldAddress)
        let app = makeLoggedInApp(server: server, tokenStore: tokenStore, addressStore: addressStore)
        let home = try #require(app.home)
        home.settings.serverAddressDraft = " 192.168.1.21:9000/ "

        await home.settings.saveAddressAndVerify()

        let request = try #require(server.requests.first)
        #expect(request.url?.absoluteString == "http://192.168.1.21:9000/api/auth/verify")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(addressStore.address == "http://192.168.1.21:9000")
        #expect(home.connection.serverAddress == "http://192.168.1.21:9000")
        #expect(home.settings.serverAddressDraft == "http://192.168.1.21:9000")
        #expect(home.settings.statusMessage == "已保存并通过验证。")
        #expect(home.settings.errorMessage == nil)
        #expect(home.connection.state == .connected)

        await home.settings.reverify()
        #expect(server.requests.last?.url?.absoluteString == "http://192.168.1.21:9000/api/auth/verify")
    }

    @Test func saveAddressFailureKeepsOldAddressAndShowsError() async throws {
        let server = StubServer(outcome: .failure(URLError(.cannotConnectToHost)))
        let tokenStore = FakeTokenStore(stored: "secret-token")
        let addressStore = FakeAddressStore(address: oldAddress)
        let app = makeLoggedInApp(server: server, tokenStore: tokenStore, addressStore: addressStore)
        let home = try #require(app.home)
        home.settings.serverAddressDraft = "192.168.1.99:8787"

        await home.settings.saveAddressAndVerify()

        #expect(addressStore.address == oldAddress)
        #expect(home.connection.serverAddress == oldAddress)
        #expect(home.settings.serverAddressDraft == "192.168.1.99:8787")
        #expect(home.settings.errorMessage == networkMessage)
        #expect(home.settings.statusMessage == nil)
        #expect(home.connection.state == .connected)
        #expect(home.settings.hasAddressChanges == true)
    }

    @Test func saveAddressUnauthorizedKeepsOldAddressAndReportsErrorWithoutLogout() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"新地址令牌无效","hint":"请检查访问令牌"}}"#,
            status: 401
        )
        let tokenStore = FakeTokenStore(stored: "secret-token")
        let addressStore = FakeAddressStore(address: oldAddress)
        let app = makeLoggedInApp(server: server, tokenStore: tokenStore, addressStore: addressStore)
        let home = try #require(app.home)
        home.settings.serverAddressDraft = "192.168.1.21:9000"

        await home.settings.saveAddressAndVerify()

        #expect(app.route == .home)
        #expect(tokenStore.stored == "secret-token")
        #expect(addressStore.address == oldAddress)
        #expect(home.connection.serverAddress == oldAddress)
        #expect(home.connection.state == .connected)
        #expect(home.settings.errorMessage == "新地址令牌无效")
        #expect(home.settings.errorHint == "请检查访问令牌")
        #expect(home.settings.statusMessage == nil)
        #expect(home.settings.isSaving == false)
        #expect(home.settings.serverAddressDraft == "192.168.1.21:9000")
    }

    @Test func invalidAddressSaveBlocksWithoutRequest() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let addressStore = FakeAddressStore(address: oldAddress)
        let app = makeLoggedInApp(server: server, addressStore: addressStore)
        let home = try #require(app.home)
        home.settings.serverAddressDraft = "ftp://example.com"

        await home.settings.saveAddressAndVerify()

        #expect(home.settings.errorMessage == "请输入有效的服务器地址。")
        #expect(server.requests.isEmpty)
        #expect(addressStore.address == oldAddress)
        #expect(home.connection.serverAddress == oldAddress)
    }

    @Test func unauthorizedDuringReverifyPerformsGlobalLogoutWithNotice() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌已失效"}}"#,
            status: 401
        )
        let tokenStore = FakeTokenStore(stored: "secret-token")
        let addressStore = FakeAddressStore(address: oldAddress)
        let app = makeLoggedInApp(server: server, tokenStore: tokenStore, addressStore: addressStore)
        let home = try #require(app.home)

        await home.settings.reverify()

        #expect(app.route == .login)
        #expect(app.home == nil)
        #expect(tokenStore.stored == nil)
        #expect(tokenStore.deleteCalls == 1)
        #expect(addressStore.address == oldAddress)
        #expect(app.login.noticeMessage == expiredNotice)
        #expect(app.login.serverAddress == oldAddress)
        #expect(app.login.token.isEmpty)
        #expect(app.login.errorMessage == nil)
    }

    @Test func logoutClearsCredentialsRouteAndShowsNoExpiredNotice() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let tokenStore = FakeTokenStore(stored: "secret-token")
        let addressStore = FakeAddressStore(address: oldAddress)
        let app = makeLoggedInApp(server: server, tokenStore: tokenStore, addressStore: addressStore)
        let home = try #require(app.home)

        home.logout()

        #expect(app.route == .login)
        #expect(app.home == nil)
        #expect(tokenStore.stored == nil)
        #expect(tokenStore.deleteCalls == 1)
        #expect(addressStore.address == oldAddress)
        #expect(app.login.noticeMessage == nil)
        #expect(app.login.serverAddress == oldAddress)
        #expect(app.login.token.isEmpty)
        #expect(app.login.errorMessage == nil)

        let relaunched = AppModel(
            tokenStore: tokenStore,
            addressStore: addressStore,
            session: server.makeSession()
        )
        #expect(relaunched.route == .login)
        #expect(relaunched.login.serverAddress == oldAddress)
        #expect(relaunched.login.noticeMessage == nil)
    }

    @Test func logoutCancelsInFlightVerificationAndIgnoresLateResult() async throws {
        let server = StubServer(outcome: .pending)
        let tokenStore = FakeTokenStore(stored: "secret-token")
        let addressStore = FakeAddressStore(address: oldAddress)
        let app = makeLoggedInApp(server: server, tokenStore: tokenStore, addressStore: addressStore)
        let home = try #require(app.home)
        let settings = home.settings

        home.launch { await settings.reverify() }
        await server.waitForRequestCount(1)
        #expect(settings.isVerifying == true)

        home.logout()
        await server.waitForCancelledCount(1)
        await waitUntil { settings.isVerifying == false }

        #expect(app.route == .login)
        #expect(app.home == nil)
        #expect(tokenStore.stored == nil)
        #expect(addressStore.address == oldAddress)
        #expect(settings.statusMessage == nil)
        #expect(settings.errorMessage == nil)
    }
}
