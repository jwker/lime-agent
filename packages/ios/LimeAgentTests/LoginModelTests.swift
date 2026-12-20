import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("LoginModel")
struct LoginModelTests {
    private let firstAddress = "http://192.168.1.20:8787"
    private let secondAddress = "http://192.168.1.21:9000"
    private let networkMessage = "无法连接服务器，请确认 lime serve 正在运行。"

    private struct SaveFailure: Error {}

    private func makeModel(
        server: StubServer,
        servers: [String] = [],
        tokens: [String: String] = [:],
        last: String? = nil,
        showsSavedServers: Bool = true,
        initialServerAddress: String? = nil,
        initialNotice: String? = nil
    ) -> (LoginModel, FakeTokenStore, FakeServerListStore) {
        let tokenStore = FakeTokenStore(tokens: tokens)
        let listStore = FakeServerListStore(
            serverAddresses: servers,
            lastAddress: last
        )
        let registry = ServerRegistry(tokenStore: tokenStore, listStore: listStore)
        let model = LoginModel(
            registry: registry,
            session: server.makeSession(),
            showsSavedServers: showsSavedServers,
            initialServerAddress: initialServerAddress,
            initialNotice: initialNotice
        )
        return (model, tokenStore, listStore)
    }

    @Test func successfulSubmitNormalizesVerifiesSavesAndNotifies() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, listStore) = makeModel(
            server: server,
            initialNotice: "登录已失效，请重新输入访问令牌。"
        )
        var authenticated: [(String, String)] = []
        model.onAuthenticated = { address, token in
            authenticated.append((address, token))
        }
        model.serverAddress = " 192.168.1.20:8787/ "
        model.token = " secret-token "

        await model.submit()

        let request = try #require(server.requests.first)
        #expect(server.requests.count == 1)
        #expect(request.url?.absoluteString == "\(firstAddress)/api/auth/verify")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(tokenStore.saveCalls == ["secret-token"])
        #expect(tokenStore.tokens[firstAddress] == "secret-token")
        #expect(listStore.serverAddresses == [firstAddress])
        #expect(listStore.lastAddress == firstAddress)
        #expect(authenticated.map(\.0) == [firstAddress])
        #expect(authenticated.map(\.1) == ["secret-token"])
        #expect(model.isSubmitting == false)
        #expect(model.errorMessage == nil)
        #expect(model.errorHint == nil)
        #expect(model.noticeMessage == nil)
        #expect(model.token.isEmpty)
    }

    @Test func successfulSubmitUpsertsTokenForExistingServerWithoutReordering() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, listStore) = makeModel(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "old-token", secondAddress: "token-b"],
            last: secondAddress
        )
        model.serverAddress = firstAddress
        model.token = "new-token"

        await model.submit()

        #expect(tokenStore.tokens[firstAddress] == "new-token")
        #expect(listStore.serverAddresses == [firstAddress, secondAddress])
        #expect(listStore.lastAddress == firstAddress)
        #expect(model.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: false),
            SavedServer(address: secondAddress, needsRelogin: false),
        ])
    }

    @Test func prefillUsesLastServerAddressAndInitialOverridesIt() {
        let server = StubServer(json: #"{"ok":true}"#)
        let (prefilled, _, _) = makeModel(
            server: server,
            servers: [firstAddress],
            tokens: [firstAddress: "token-a"],
            last: firstAddress
        )
        #expect(prefilled.serverAddress == firstAddress)

        let (overridden, _, _) = makeModel(
            server: server,
            servers: [firstAddress],
            tokens: [firstAddress: "token-a"],
            last: firstAddress,
            showsSavedServers: false,
            initialServerAddress: secondAddress,
            initialNotice: "登录已失效，请重新输入访问令牌。"
        )
        #expect(overridden.serverAddress == secondAddress)
        #expect(overridden.noticeMessage == "登录已失效，请重新输入访问令牌。")
        #expect(overridden.showsSavedServers == false)
    }

    @Test func invalidAddressBlocksWithoutRequest() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, listStore) = makeModel(server: server)
        model.serverAddress = "   "
        model.token = "secret-token"

        await model.submit()

        #expect(model.errorMessage == "请输入有效的服务器地址。")
        #expect(model.errorHint == nil)
        #expect(server.requests.isEmpty)
        #expect(tokenStore.tokens.isEmpty)
        #expect(listStore.serverAddresses == [])
        #expect(model.isSubmitting == false)
    }

    @Test func malformedAddressBlocksWithoutRequest() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, _) = makeModel(server: server)
        model.serverAddress = "http://"
        model.token = "secret-token"

        await model.submit()

        #expect(model.errorMessage == "请输入有效的服务器地址。")
        #expect(server.requests.isEmpty)
        #expect(tokenStore.tokens.isEmpty)
    }

    @Test func emptyTokenBlocksWithoutRequest() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, listStore) = makeModel(server: server)
        model.serverAddress = "192.168.1.20:8787"
        model.token = "   "

        await model.submit()

        #expect(model.errorMessage == "请输入访问令牌。")
        #expect(model.errorHint == nil)
        #expect(server.requests.isEmpty)
        #expect(tokenStore.tokens.isEmpty)
        #expect(listStore.serverAddresses == [])
    }

    @Test func verificationFailureShowsServerErrorAndDoesNotSave() async {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌错误","hint":"请在终端查看"}}"#,
            status: 401
        )
        let (model, tokenStore, listStore) = makeModel(server: server)
        var authenticatedCount = 0
        model.onAuthenticated = { _, _ in authenticatedCount += 1 }
        model.serverAddress = "192.168.1.20:8787"
        model.token = "bad-token"

        await model.submit()

        #expect(model.errorMessage == "令牌错误")
        #expect(model.errorHint == "请在终端查看")
        #expect(tokenStore.saveCalls.isEmpty)
        #expect(tokenStore.tokens.isEmpty)
        #expect(listStore.serverAddresses == [])
        #expect(authenticatedCount == 0)
        #expect(model.isSubmitting == false)
        #expect(model.token == "bad-token")
    }

    @Test func networkFailureShowsUnavailableMessage() async {
        let server = StubServer(outcome: .failure(URLError(.notConnectedToInternet)))
        let (model, tokenStore, listStore) = makeModel(server: server)
        model.serverAddress = "192.168.1.20:8787"
        model.token = "secret-token"

        await model.submit()

        #expect(model.errorMessage == networkMessage)
        #expect(model.errorHint == nil)
        #expect(tokenStore.tokens.isEmpty)
        #expect(listStore.serverAddresses == [])
    }

    @Test func malformedResponseShowsInvalidResponseMessage() async {
        let server = StubServer(json: "not json")
        let (model, tokenStore, _) = makeModel(server: server)
        model.serverAddress = "192.168.1.20:8787"
        model.token = "secret-token"

        await model.submit()

        #expect(model.errorMessage == "服务器响应格式错误。")
        #expect(tokenStore.tokens.isEmpty)
    }

    @Test func tokenSaveFailureShowsErrorAndDoesNotSaveAddress() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let tokenStore = FakeTokenStore()
        tokenStore.saveError = SaveFailure()
        let listStore = FakeServerListStore(serverAddresses: [])
        let registry = ServerRegistry(tokenStore: tokenStore, listStore: listStore)
        let model = LoginModel(registry: registry, session: server.makeSession())
        var authenticatedCount = 0
        model.onAuthenticated = { _, _ in authenticatedCount += 1 }
        model.serverAddress = "192.168.1.20:8787"
        model.token = "secret-token"

        await model.submit()

        #expect(model.errorMessage == "无法保存登录信息，请重试。")
        #expect(model.errorHint == nil)
        #expect(tokenStore.tokens.isEmpty)
        #expect(listStore.serverAddresses == [])
        #expect(authenticatedCount == 0)
        #expect(model.isSubmitting == false)
    }

    @Test func resetForLogoutShowsNoticeAndNextSubmitClearsIt() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, listStore) = makeModel(server: server)
        model.resetForLogout(serverAddress: firstAddress, notice: "登录已失效，请重新输入访问令牌。")

        #expect(model.serverAddress == firstAddress)
        #expect(model.token.isEmpty)
        #expect(model.noticeMessage == "登录已失效，请重新输入访问令牌。")
        #expect(model.errorMessage == nil)

        model.token = "new-token"
        await model.submit()

        #expect(model.noticeMessage == nil)
        #expect(model.errorMessage == nil)
        #expect(tokenStore.tokens[firstAddress] == "new-token")
        #expect(listStore.serverAddresses == [firstAddress])
    }

    @Test func retryAfterFailureClearsErrorAndSucceeds() async {
        let server = StubServer(outcome: .failure(URLError(.timedOut)))
        let (model, tokenStore, listStore) = makeModel(server: server)
        var authenticatedCount = 0
        model.onAuthenticated = { _, _ in authenticatedCount += 1 }
        model.serverAddress = "192.168.1.20:8787"
        model.token = "secret-token"

        await model.submit()
        #expect(model.errorMessage == networkMessage)

        server.setOutcome(.json(#"{"ok":true}"#))
        await model.submit()

        #expect(model.errorMessage == nil)
        #expect(model.errorHint == nil)
        #expect(server.requests.count == 2)
        #expect(tokenStore.tokens[firstAddress] == "secret-token")
        #expect(listStore.serverAddresses == [firstAddress])
        #expect(authenticatedCount == 1)
    }

    @Test func savedServersExposeRegistryEntriesWithReloginState() {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, _, _) = makeModel(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a"]
        )

        #expect(model.savedServers == [
            SavedServer(address: firstAddress, needsRelogin: false),
            SavedServer(address: secondAddress, needsRelogin: true),
        ])
    }

    @Test func selectingSavedServerVerifiesWithStoredTokenAndNotifies() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, _) = makeModel(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"]
        )
        var authenticated: [(String, String)] = []
        model.onAuthenticated = { address, token in
            authenticated.append((address, token))
        }

        await model.selectSavedServer(secondAddress)

        let request = try #require(server.requests.first)
        #expect(request.url?.absoluteString == "\(secondAddress)/api/auth/verify")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer token-b")
        #expect(authenticated.map(\.0) == [secondAddress])
        #expect(authenticated.map(\.1) == ["token-b"])
        #expect(model.switchingAddress == nil)
        #expect(model.errorMessage == nil)
        #expect(tokenStore.tokens[secondAddress] == "token-b")
    }

    @Test func selectingSavedServerWithoutTokenPrefillsFormWithoutRequest() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, _, _) = makeModel(
            server: server,
            servers: [firstAddress],
            tokens: [:]
        )
        var authenticatedCount = 0
        model.onAuthenticated = { _, _ in authenticatedCount += 1 }

        await model.selectSavedServer(firstAddress)

        #expect(model.serverAddress == firstAddress)
        #expect(model.token.isEmpty)
        #expect(server.requests.isEmpty)
        #expect(authenticatedCount == 0)
    }

    @Test func selectingSavedServerWithInvalidTokenClearsOnlyThatTokenAndPrefills() async {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌已失效","hint":"请重新输入访问令牌"}}"#,
            status: 401
        )
        let (model, tokenStore, _) = makeModel(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [firstAddress: "token-a", secondAddress: "token-b"]
        )
        var authenticatedCount = 0
        model.onAuthenticated = { _, _ in authenticatedCount += 1 }

        await model.selectSavedServer(secondAddress)

        #expect(model.errorMessage == "令牌已失效")
        #expect(model.errorHint == "请重新输入访问令牌")
        #expect(tokenStore.tokens[secondAddress] == nil)
        #expect(tokenStore.tokens[firstAddress] == "token-a")
        #expect(tokenStore.deleteCalls == [secondAddress])
        #expect(model.serverAddress == secondAddress)
        #expect(model.token.isEmpty)
        #expect(authenticatedCount == 0)
        #expect(model.switchingAddress == nil)
    }

    @Test func selectingSavedServerNetworkFailureKeepsTokenAndShowsError() async {
        let server = StubServer(outcome: .failure(URLError(.cannotConnectToHost)))
        let (model, tokenStore, _) = makeModel(
            server: server,
            servers: [firstAddress, secondAddress],
            tokens: [secondAddress: "token-b"]
        )

        await model.selectSavedServer(secondAddress)

        #expect(model.errorMessage == networkMessage)
        #expect(tokenStore.tokens[secondAddress] == "token-b")
        #expect(model.switchingAddress == nil)
    }
}
