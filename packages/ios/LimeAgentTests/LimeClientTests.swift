import Foundation
import Testing
@testable import LimeAgent

@Suite("LimeClient.verify")
struct LimeClientTests {
    private func client(
        base: String = "http://192.168.1.20:8787",
        token: String = "secret-token",
        server: StubServer
    ) -> LimeClient {
        LimeClient(
            baseURL: URL(string: base)!,
            token: token,
            session: server.makeSession()
        )
    }

    private func capturedError(from operation: () async throws -> Void) async -> LimeError? {
        do {
            try await operation()
            Issue.record("Expected operation to throw LimeError")
            return nil
        } catch let error as LimeError {
            return error
        } catch {
            Issue.record("Unexpected error: \(error)")
            return nil
        }
    }

    @Test func sendsGETWithBearerTokenToVerifyEndpoint() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        try await client(server: server).verify()

        let request = try #require(server.requests.first)
        #expect(request.url?.absoluteString == "http://192.168.1.20:8787/api/auth/verify")
        #expect(request.httpMethod == "GET")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(request.url?.absoluteString.contains("secret-token") == false)
    }

    @Test func appendsEndpointAfterBasePath() async throws {
        let server = StubServer(json: #"{"ok":true}"#)
        try await client(base: "https://example.com/lime", server: server).verify()

        let request = try #require(server.requests.first)
        #expect(request.url?.absoluteString == "https://example.com/lime/api/auth/verify")
    }

    @Test func mapsErrorEnvelope() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"BAD_REQUEST","message":"令牌无效","hint":"请检查令牌"}}"#,
            status: 400
        )
        let error = await capturedError { try await client(server: server).verify() }
        #expect(error == .server(status: 400, message: "令牌无效", hint: "请检查令牌", code: "BAD_REQUEST"))
    }

    @Test func mapsUnauthorized() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌已失效"}}"#,
            status: 401
        )
        let error = await capturedError { try await client(server: server).verify() }
        #expect(error == .unauthorized(message: "令牌已失效", hint: nil, code: "UNAUTHORIZED"))
        #expect(error?.isUnauthorized == true)
    }

    @Test func mapsNonJSONErrorBodyToDefaultMessage() async throws {
        let server = StubServer(outcome: .text("upstream down", status: 503))
        let error = await capturedError { try await client(server: server).verify() }
        #expect(error == .server(status: 503, message: "请求失败（503）。", hint: nil, code: nil))
    }

    @Test func mapsErrorEnvelopeWithoutMessageToDefaultMessage() async throws {
        let server = StubServer(json: #"{"error":{"code":"BAD_REQUEST"}}"#, status: 400)
        let error = await capturedError { try await client(server: server).verify() }
        #expect(error == .server(status: 400, message: "请求失败（400）。", hint: nil, code: "BAD_REQUEST"))
    }

    @Test func mapsMalformedSuccessBodyToInvalidResponse() async throws {
        let server = StubServer(json: "not json")
        let error = await capturedError { try await client(server: server).verify() }
        #expect(error == .invalidResponse)
    }

    @Test func mapsOkFalseToInvalidResponse() async throws {
        let server = StubServer(json: #"{"ok":false}"#)
        let error = await capturedError { try await client(server: server).verify() }
        #expect(error == .invalidResponse)
    }

    @Test func mapsNetworkFailureToUnavailableMessage() async throws {
        let server = StubServer(outcome: .failure(URLError(.cannotConnectToHost)))
        let error = await capturedError { try await client(server: server).verify() }
        #expect(error == .network)
        #expect(error?.userMessage == "无法连接服务器，请确认 lime serve 正在运行。")
    }

    @Test func invokesUnauthorizedHandlerOn401Only() async throws {
        actor Counter {
            private(set) var value = 0
            func increment() { value += 1 }
        }

        let counter = Counter()
        let unauthorizedServer = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌已失效"}}"#,
            status: 401
        )
        let unauthorizedClient = LimeClient(
            baseURL: URL(string: "http://192.168.1.20:8787")!,
            token: "secret-token",
            session: unauthorizedServer.makeSession(),
            onUnauthorized: { await counter.increment() }
        )
        _ = await capturedError { try await unauthorizedClient.verify() }
        #expect(await counter.value == 1)

        let badRequestServer = StubServer(
            json: #"{"error":{"code":"BAD_REQUEST","message":"请求无效"}}"#,
            status: 400
        )
        let badRequestClient = LimeClient(
            baseURL: URL(string: "http://192.168.1.20:8787")!,
            token: "secret-token",
            session: badRequestServer.makeSession(),
            onUnauthorized: { await counter.increment() }
        )
        _ = await capturedError { try await badRequestClient.verify() }
        #expect(await counter.value == 1)

        let successServer = StubServer(json: #"{"ok":true}"#)
        let successClient = LimeClient(
            baseURL: URL(string: "http://192.168.1.20:8787")!,
            token: "secret-token",
            session: successServer.makeSession(),
            onUnauthorized: { await counter.increment() }
        )
        try await successClient.verify()
        #expect(await counter.value == 1)
    }

    @Test func exposesUnifiedUserMessages() {
        #expect(LimeError.network.userMessage == "无法连接服务器，请确认 lime serve 正在运行。")
        #expect(LimeError.invalidResponse.userMessage == "服务器响应格式错误。")
        #expect(LimeError.server(status: 500, message: "请求失败（500）。", hint: nil, code: nil).userMessage == "请求失败（500）。")
        #expect(LimeError.unauthorized(message: "访问令牌无效", hint: "检查令牌", code: "UNAUTHORIZED").userMessage == "访问令牌无效")
        #expect(LimeError.unauthorized(message: "访问令牌无效", hint: "检查令牌", code: "UNAUTHORIZED").hint == "检查令牌")
        #expect(LimeError.network.isUnauthorized == false)
    }
}
