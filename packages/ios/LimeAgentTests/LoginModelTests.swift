import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("LoginModel")
struct LoginModelTests {


    private struct SaveFailure: Error {}

    private func makeModel(
        server: StubServer,
        tokenStore: FakeTokenStore = FakeTokenStore(),
        addressStore: FakeAddressStore = FakeAddressStore()
    ) -> (LoginModel, FakeTokenStore, FakeAddressStore) {
        let model = LoginModel(
            tokenStore: tokenStore,
            addressStore: addressStore,
            session: server.makeSession()
        )
        return (model, tokenStore, addressStore)
    }

    @Test func successfulSubmitNormalizesVerifiesSavesAndNotifies() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, addressStore) = makeModel(server: server)
        var authenticatedCount = 0
        model.onAuthenticated = { _, _ in authenticatedCount += 1 }
        model.serverAddress = " 192.168.1.20:8787/ "
        model.token = " secret-token "

        await model.submit()

        let request = try #require(server.requests.first)
        #expect(server.requests.count == 1)
        #expect(request.url?.absoluteString == "http://192.168.1.20:8787/api/auth/verify")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(tokenStore.saveCalls == ["secret-token"])
        #expect(tokenStore.stored == "secret-token")
        #expect(addressStore.address == "http://192.168.1.20:8787")
        #expect(authenticatedCount == 1)
        #expect(model.isSubmitting == false)
        #expect(model.errorMessage == nil)
        #expect(model.errorHint == nil)
        #expect(model.token.isEmpty)
    }

    @Test func invalidAddressBlocksWithoutRequest() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, addressStore) = makeModel(server: server)
        model.serverAddress = "   "
        model.token = "secret-token"

        await model.submit()

        #expect(model.errorMessage == "请输入有效的服务器地址。")
        #expect(model.errorHint == nil)
        #expect(server.requests.isEmpty)
        #expect(tokenStore.stored == nil)
        #expect(addressStore.address == nil)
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
        #expect(tokenStore.stored == nil)
    }

    @Test func emptyTokenBlocksWithoutRequest() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, addressStore) = makeModel(server: server)
        model.serverAddress = "192.168.1.20:8787"
        model.token = "   "

        await model.submit()

        #expect(model.errorMessage == "请输入访问令牌。")
        #expect(model.errorHint == nil)
        #expect(server.requests.isEmpty)
        #expect(tokenStore.stored == nil)
        #expect(addressStore.address == nil)
    }

    @Test func verificationFailureShowsServerErrorAndDoesNotSave() async {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌错误","hint":"请在终端查看"}}"#,
            status: 401
        )
        let (model, tokenStore, addressStore) = makeModel(server: server)
        var authenticatedCount = 0
        model.onAuthenticated = { _, _ in authenticatedCount += 1 }
        model.serverAddress = "192.168.1.20:8787"
        model.token = "bad-token"

        await model.submit()

        #expect(model.errorMessage == "令牌错误")
        #expect(model.errorHint == "请在终端查看")
        #expect(tokenStore.saveCalls.isEmpty)
        #expect(tokenStore.stored == nil)
        #expect(addressStore.address == nil)
        #expect(authenticatedCount == 0)
        #expect(model.isSubmitting == false)
        #expect(model.token == "bad-token")
    }

    @Test func networkFailureShowsUnavailableMessage() async {
        let server = StubServer(outcome: .failure(URLError(.notConnectedToInternet)))
        let (model, tokenStore, addressStore) = makeModel(server: server)
        model.serverAddress = "192.168.1.20:8787"
        model.token = "secret-token"

        await model.submit()

        #expect(model.errorMessage == "无法连接服务器，请确认 lime serve 正在运行。")
        #expect(model.errorHint == nil)
        #expect(tokenStore.stored == nil)
        #expect(addressStore.address == nil)
    }

    @Test func malformedResponseShowsInvalidResponseMessage() async {
        let server = StubServer(json: "not json")
        let (model, tokenStore, _) = makeModel(server: server)
        model.serverAddress = "192.168.1.20:8787"
        model.token = "secret-token"

        await model.submit()

        #expect(model.errorMessage == "服务器响应格式错误。")
        #expect(tokenStore.stored == nil)
    }

    @Test func tokenSaveFailureShowsErrorAndDoesNotSaveAddress() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let tokenStore = FakeTokenStore()
        tokenStore.saveError = SaveFailure()
        let (model, _, addressStore) = makeModel(
            server: server,
            tokenStore: tokenStore,
            addressStore: FakeAddressStore()
        )
        var authenticatedCount = 0
        model.onAuthenticated = { _, _ in authenticatedCount += 1 }
        model.serverAddress = "192.168.1.20:8787"
        model.token = "secret-token"

        await model.submit()

        #expect(model.errorMessage == "无法保存登录信息，请重试。")
        #expect(model.errorHint == nil)
        #expect(tokenStore.stored == nil)
        #expect(addressStore.address == nil)
        #expect(authenticatedCount == 0)
        #expect(model.isSubmitting == false)
    }

    @Test func resetForLogoutShowsNoticeAndNextSubmitClearsIt() async {
        let server = StubServer(json: #"{"ok":true}"#)
        let (model, tokenStore, addressStore) = makeModel(server: server)
        model.resetForLogout(serverAddress: "http://192.168.1.20:8787", notice: "登录已失效，请重新输入访问令牌。")

        #expect(model.serverAddress == "http://192.168.1.20:8787")
        #expect(model.token.isEmpty)
        #expect(model.noticeMessage == "登录已失效，请重新输入访问令牌。")
        #expect(model.errorMessage == nil)

        model.token = "new-token"
        await model.submit()

        #expect(model.noticeMessage == nil)
        #expect(model.errorMessage == nil)
        #expect(tokenStore.stored == "new-token")
        #expect(addressStore.address == "http://192.168.1.20:8787")
    }

    @Test func retryAfterFailureClearsErrorAndSucceeds() async {
        let server = StubServer(outcome: .failure(URLError(.timedOut)))
        let (model, tokenStore, addressStore) = makeModel(server: server)
        var authenticatedCount = 0
        model.onAuthenticated = { _, _ in authenticatedCount += 1 }
        model.serverAddress = "192.168.1.20:8787"
        model.token = "secret-token"

        await model.submit()
        #expect(model.errorMessage == "无法连接服务器，请确认 lime serve 正在运行。")

        server.setOutcome(.json(#"{"ok":true}"#))
        await model.submit()

        #expect(model.errorMessage == nil)
        #expect(model.errorHint == nil)
        #expect(server.requests.count == 2)
        #expect(tokenStore.stored == "secret-token")
        #expect(addressStore.address == "http://192.168.1.20:8787")
        #expect(authenticatedCount == 1)
    }
}
