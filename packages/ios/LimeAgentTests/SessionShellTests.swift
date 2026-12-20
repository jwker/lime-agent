import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Session shell, settings and logout")
struct SessionShellTests {
    private let firstAddress = "http://192.168.1.20:8787"
    private let secondAddress = "http://192.168.1.21:9000"
    private let networkMessage = "无法连接服务器，请确认 lime serve 正在运行。"
    private let expiredNotice = "登录已失效，请重新输入访问令牌。"
    private let reloginNotice = "该服务器的访问令牌已失效，请重新输入访问令牌。"

    private func makeSession(
        _ server: StubServer,
        cookieStorage: HTTPCookieStorage? = nil
    ) -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpAdditionalHeaders = [URLProtocolStub.serverHeader: server.id]
        configuration.protocolClasses = [URLProtocolStub.self]
        if let cookieStorage {
            configuration.httpCookieStorage = cookieStorage
        }
        return URLSession(configuration: configuration)
    }

    private func makeApp(
        server: StubServer,
        servers: [String]? = nil,
        tokens: [String: String]? = nil,
        active: String? = nil,
        last: String? = nil,
        session: URLSession? = nil
    ) -> (AppModel, FakeTokenStore, FakeServerListStore) {
        let servers = servers ?? [firstAddress]
        let tokens = tokens ?? [firstAddress: "secret-token"]
        let tokenStore = FakeTokenStore(tokens: tokens)
        let listStore = FakeServerListStore(
            serverAddresses: servers,
            activeAddress: active ?? servers.first,
            lastAddress: last ?? servers.first
        )
        let app = AppModel(
            registry: ServerRegistry(tokenStore: tokenStore, listStore: listStore),
            session: session ?? server.makeSession()
        )
        return (app, tokenStore, listStore)
    }

    private func makeCookie(name: String, domain: String) throws -> HTTPCookie {
        try #require(HTTPCookie(properties: [
            .name: name,
            .value: "1",
            .domain: domain,
            .path: "/",
        ]))
    }

    @Test func savedCredentialsBuildHomeShellWithSettingsAndVersionData() throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (app, _, _) = makeApp(server: server)
        let home = try #require(app.home)

        #expect(app.route == .home)
        #expect(home.selectedTab == .sessions)
        #expect(home.connection.serverAddress == firstAddress)
        #expect(home.connection.state == .connected)
        #expect(home.isSettingsPresented == false)
        #expect(home.settings.serverAddress == firstAddress)
        #expect(home.settings.connectionTitle == "已连接")
        #expect(home.settings.connectionDetail == "lime serve · 令牌验证通过")
        #expect(home.settings.savedServers == [
            SettingsModel.SavedServerRow(
                address: firstAddress,
                isCurrent: true,
                needsRelogin: false
            ),
        ])
        #expect(home.settings.versionText == "Lime Agent 1.0.0（1）· 需要 iOS 26 或更高版本")

        home.openSettings()
        #expect(home.isSettingsPresented == true)
    }

    @Test func settingsReverifyCallsVerifyWithCurrentTokenAndReportsSuccess() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (app, _, _) = makeApp(server: server)
        let home = try #require(app.home)

        await home.settings.reverify()

        let request = try #require(server.requests.first)
        #expect(server.requests.count == 1)
        #expect(request.url?.absoluteString == "\(firstAddress)/api/auth/verify")
        #expect(request.httpMethod == "GET")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(home.settings.statusMessage == "验证成功，连接正常。")
        #expect(home.settings.errorMessage == nil)
        #expect(home.settings.isVerifying == false)
        #expect(home.connection.state == .connected)
    }

    @Test func settingsReverifyNetworkFailureShowsErrorAndMarksConnectionUnreachable() async throws {
        let server = StubServer(outcome: .failure(URLError(.cannotConnectToHost)))
        let (app, _, _) = makeApp(server: server)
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
        let (app, _, _) = makeApp(server: server)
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
        let (app, _, _) = makeApp(server: server)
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
        let (app, _, _) = makeApp(server: server)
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

    @Test func settingsListsServersInOrderWithCurrentAndReloginState() throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (app, _, _) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [secondAddress: "token-b"],
            active: secondAddress
        )
        let home = try #require(app.home)

        #expect(home.settings.savedServers == [
            SettingsModel.SavedServerRow(
                address: firstAddress,
                isCurrent: false,
                needsRelogin: true
            ),
            SettingsModel.SavedServerRow(
                address: secondAddress,
                isCurrent: true,
                needsRelogin: false
            ),
        ])
    }

    @Test func unauthorizedDuringReverifyKeepsCurrentServerForReloginAndOthersIntact() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌已失效"}}"#,
            status: 401
        )
        let (app, tokenStore, listStore) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"],
            active: firstAddress,
            last: firstAddress
        )
        let home = try #require(app.home)

        await home.settings.reverify()

        #expect(app.route == .login)
        #expect(app.home == nil)
        #expect(tokenStore.tokens[firstAddress] == nil)
        #expect(tokenStore.tokens[secondAddress] == "token-b")
        #expect(tokenStore.deleteCalls == [firstAddress])
        #expect(app.registry.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: true),
            SavedServer(address: secondAddress, needsRelogin: false),
        ])
        #expect(listStore.activeAddress == nil)
        #expect(app.login.noticeMessage == expiredNotice)
        #expect(app.login.serverAddress == firstAddress)
        #expect(app.login.token.isEmpty)
        #expect(app.login.errorMessage == nil)
    }

    @Test func logoutRemovesOnlyCurrentServerAndPrefillsItsAddress() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (app, tokenStore, listStore) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"],
            active: secondAddress,
            last: secondAddress
        )
        let home = try #require(app.home)

        home.logout()

        #expect(app.route == .login)
        #expect(app.home == nil)
        #expect(tokenStore.tokens[secondAddress] == nil)
        #expect(tokenStore.tokens[firstAddress] == "token-a")
        #expect(app.registry.servers == [firstAddress])
        #expect(listStore.serverAddresses == [firstAddress])
        #expect(listStore.activeAddress == nil)
        #expect(app.login.noticeMessage == nil)
        #expect(app.login.serverAddress == secondAddress)
        #expect(app.login.token.isEmpty)
        #expect(app.login.errorMessage == nil)
        #expect(app.login.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: false),
        ])

        let relaunched = AppModel(
            registry: ServerRegistry(tokenStore: tokenStore, listStore: listStore),
            session: server.makeSession()
        )
        #expect(relaunched.route == .login)
        #expect(relaunched.login.serverAddress == secondAddress)
        #expect(relaunched.login.noticeMessage == nil)
        #expect(relaunched.login.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: false),
        ])
    }

    @Test func logoutCancelsInFlightVerificationAndIgnoresLateResult() async throws {
        let server = StubServer(outcome: .pending)
        let (app, tokenStore, _) = makeApp(server: server)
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
        #expect(tokenStore.tokens[firstAddress] == nil)
        #expect(settings.statusMessage == nil)
        #expect(settings.errorMessage == nil)
    }

    @Test func switchingToSavedServerVerifiesThenReplacesHome() async throws {
        let server = StubServer(responder: { request in
            guard request.url?.host == "192.168.1.21" else {
                return .json(#"{"ok":true}"#)
            }
            return .json(#"{"ok":true}"#)
        })
        let (app, tokenStore, listStore) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"],
            active: firstAddress
        )
        let oldHome = try #require(app.home)
        oldHome.selectedTab = .agents
        oldHome.isSettingsPresented = true

        await oldHome.settings.switchToSavedServer(secondAddress)

        let request = try #require(server.requests.first)
        #expect(request.url?.absoluteString == "\(secondAddress)/api/auth/verify")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer token-b")
        #expect(app.route == .home)
        #expect(app.connectedServerAddress == secondAddress)
        #expect(app.registry.activeServer == secondAddress)
        #expect(listStore.activeAddress == secondAddress)
        #expect(listStore.serverAddresses == [firstAddress, secondAddress])
        #expect(tokenStore.tokens == [firstAddress: "token-a", secondAddress: "token-b"])
        let newHome = try #require(app.home)
        #expect(newHome !== oldHome)
        #expect(newHome.connection.serverAddress == secondAddress)
        #expect(newHome.selectedTab == .sessions)
        #expect(newHome.isSettingsPresented == false)
        #expect(oldHome.settings.switchingAddress == nil)
    }

    @Test func switchingToSavedServerNetworkFailureStaysOnCurrentServer() async throws {
        let server = StubServer(responder: { request in
            if request.url?.host == "192.168.1.21" {
                return .failure(URLError(.cannotConnectToHost))
            }
            return .json(#"{"ok":true}"#)
        })
        let (app, tokenStore, listStore) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"],
            active: firstAddress
        )
        let home = try #require(app.home)

        await home.settings.switchToSavedServer(secondAddress)

        #expect(app.route == .home)
        #expect(app.home === home)
        #expect(app.connectedServerAddress == firstAddress)
        #expect(app.registry.activeServer == firstAddress)
        #expect(listStore.activeAddress == firstAddress)
        #expect(tokenStore.tokens[secondAddress] == "token-b")
        #expect(home.settings.errorMessage == networkMessage)
        #expect(home.settings.errorHint == nil)
        #expect(home.settings.switchingAddress == nil)
        #expect(home.settings.loginSheet == nil)
    }

    @Test func switchingUnauthorizedClearsTokenAndPresentsReloginSheet() async throws {
        let server = StubServer(responder: { request in
            if request.url?.host == "192.168.1.21" {
                return .json(
                    #"{"error":{"code":"UNAUTHORIZED","message":"令牌已失效"}}"#,
                    status: 401
                )
            }
            return .json(#"{"ok":true}"#)
        })
        let (app, tokenStore, listStore) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"],
            active: firstAddress
        )
        let home = try #require(app.home)

        await home.settings.switchToSavedServer(secondAddress)

        #expect(app.route == .home)
        #expect(app.home === home)
        #expect(app.registry.activeServer == firstAddress)
        #expect(listStore.activeAddress == firstAddress)
        #expect(tokenStore.tokens[secondAddress] == nil)
        #expect(tokenStore.tokens[firstAddress] == "token-a")
        #expect(home.settings.switchingAddress == nil)
        #expect(home.settings.errorMessage == nil)
        #expect(home.settings.savedServers == [
            SettingsModel.SavedServerRow(
                address: firstAddress,
                isCurrent: true,
                needsRelogin: false
            ),
            SettingsModel.SavedServerRow(
                address: secondAddress,
                isCurrent: false,
                needsRelogin: true
            ),
        ])
        let sheet = try #require(home.settings.loginSheet)
        #expect(sheet.title == "重新登录")
        #expect(sheet.model.serverAddress == secondAddress)
        #expect(sheet.model.token.isEmpty)
        #expect(sheet.model.noticeMessage == reloginNotice)
    }

    @Test func switchingToServerNeedingReloginPresentsSheetWithoutRequest() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (app, _, _) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a"],
            active: firstAddress
        )
        let home = try #require(app.home)

        await home.settings.switchToSavedServer(secondAddress)

        #expect(server.requests.isEmpty)
        #expect(app.connectedServerAddress == firstAddress)
        let sheet = try #require(home.settings.loginSheet)
        #expect(sheet.title == "重新登录")
        #expect(sheet.model.serverAddress == secondAddress)
        #expect(sheet.model.token.isEmpty)
        #expect(sheet.model.noticeMessage == nil)
    }

    @Test func addServerPresentsBlankFormAndSwitchesAfterLogin() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (app, tokenStore, listStore) = makeApp(
            server: server,
            servers: [firstAddress],
            tokens: [firstAddress: "token-a"],
            active: firstAddress
        )
        let home = try #require(app.home)

        home.settings.presentAddServer()

        let sheet = try #require(home.settings.loginSheet)
        #expect(sheet.title == "添加服务器")
        #expect(sheet.model.showsSavedServers == false)
        #expect(sheet.model.serverAddress.isEmpty)
        #expect(sheet.model.token.isEmpty)

        sheet.model.serverAddress = "192.168.1.21:9000"
        sheet.model.token = "token-b"
        await sheet.model.submit()

        #expect(app.route == .home)
        #expect(app.connectedServerAddress == secondAddress)
        #expect(app.registry.servers == [firstAddress, secondAddress])
        #expect(app.registry.activeServer == secondAddress)
        #expect(tokenStore.tokens == [firstAddress: "token-a", secondAddress: "token-b"])
        #expect(listStore.serverAddresses == [firstAddress, secondAddress])
        #expect(listStore.activeAddress == secondAddress)
        #expect(listStore.lastAddress == secondAddress)
    }

    @Test func reloginSheetSavesNewTokenAndSwitchesToServer() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (app, tokenStore, listStore) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a"],
            active: firstAddress
        )
        let home = try #require(app.home)
        home.settings.presentRelogin(address: secondAddress)

        let sheet = try #require(home.settings.loginSheet)
        #expect(sheet.title == "重新登录")
        #expect(sheet.model.serverAddress == secondAddress)
        sheet.model.token = "token-b-new"
        await sheet.model.submit()

        #expect(app.connectedServerAddress == secondAddress)
        #expect(app.registry.servers == [firstAddress, secondAddress])
        #expect(tokenStore.tokens == [firstAddress: "token-a", secondAddress: "token-b-new"])
        #expect(listStore.activeAddress == secondAddress)
        #expect(app.registry.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: false),
            SavedServer(address: secondAddress, needsRelogin: false),
        ])
    }

    @Test func removingServerOnlyAllowsNonCurrentServers() throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (app, tokenStore, listStore) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"],
            active: firstAddress
        )
        let home = try #require(app.home)

        home.settings.removeServer(firstAddress)
        #expect(app.registry.servers == [firstAddress, secondAddress])
        #expect(tokenStore.tokens[firstAddress] == "token-a")

        home.settings.removeServer(secondAddress)
        #expect(app.registry.servers == [firstAddress])
        #expect(listStore.serverAddresses == [firstAddress])
        #expect(tokenStore.tokens[secondAddress] == nil)
        #expect(tokenStore.tokens[firstAddress] == "token-a")
        #expect(home.settings.savedServers == [
            SettingsModel.SavedServerRow(
                address: firstAddress,
                isCurrent: true,
                needsRelogin: false
            ),
        ])
    }

    @Test func switchingClearsPreviewCookiesAndKeepsOtherCookies() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let cookieStorage = HTTPCookieStorage.sharedCookieStorage(
            forGroupContainerIdentifier: "LimeAgentTests.cookies.\(UUID().uuidString)"
        )
        cookieStorage.setCookie(try makeCookie(name: "lime_preview", domain: "192.168.1.20"))
        cookieStorage.setCookie(try makeCookie(name: "other_cookie", domain: "192.168.1.20"))
        let (app, _, _) = makeApp(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"],
            active: firstAddress,
            session: makeSession(server, cookieStorage: cookieStorage)
        )
        let home = try #require(app.home)

        await home.settings.switchToSavedServer(secondAddress)

        let cookies = cookieStorage.cookies ?? []
        #expect(cookies.contains(where: { $0.name == "lime_preview" }) == false)
        #expect(cookies.contains(where: { $0.name == "other_cookie" }))
        #expect(app.connectedServerAddress == secondAddress)
    }

    @Test func logoutClearsPreviewCookies() throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let cookieStorage = HTTPCookieStorage.sharedCookieStorage(
            forGroupContainerIdentifier: "LimeAgentTests.cookies.\(UUID().uuidString)"
        )
        cookieStorage.setCookie(try makeCookie(name: "lime_preview", domain: "192.168.1.20"))
        let (app, _, _) = makeApp(
            server: server,
            session: makeSession(server, cookieStorage: cookieStorage)
        )
        let home = try #require(app.home)

        home.logout()

        #expect(cookieStorage.cookies?.contains(where: { $0.name == "lime_preview" }) == false)
        #expect(app.route == .login)
    }
}
