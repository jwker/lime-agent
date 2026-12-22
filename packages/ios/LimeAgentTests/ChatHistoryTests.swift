import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Chat history")
struct ChatHistoryTests {
    private let baseAddress = "http://192.168.1.20:8787"
    private let networkMessage = "无法连接服务器，请确认 lime serve 正在运行。"

    private func makeConnection(server: StubServer) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            session: server.makeSession()
        )
    }

    private func makeApp(
        server: StubServer,
        tokenStore: FakeTokenStore? = nil
    ) -> AppModel {
        let tokenStore = tokenStore ?? FakeTokenStore(tokens: [baseAddress: "secret-token"])
        return AppModel(
            registry: ServerRegistry(
                tokenStore: tokenStore,
                listStore: FakeServerListStore(
                    serverAddresses: [baseAddress],
                    activeAddress: baseAddress,
                    lastAddress: baseAddress
                )
            ),
            session: server.makeSession()
        )
    }

    private func historyBody(items: String, nextCursor: String? = nil, running: Bool = false) -> String {
        let cursorPart = nextCursor.map { ",\"nextCursor\":\"\($0)\"" } ?? ""
        return "{\"items\":[\(items)],\"running\":\(running ? "true" : "false")\(cursorPart)}"
    }

    private func urlComponents(of request: URLRequest) throws -> URLComponents {
        let url = try #require(request.url)
        return try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
    }

    @Test func loadsExistingSessionHistoryWithLimitAndBearerToken() async throws {
        let server = StubServer(json: historyBody(items: """
        {"type":"user_message","id":"m1","text":"帮我看看这个报错","createdAt":"2026-12-16T10:00:00.000Z"},
        {"type":"assistant_message","id":"m2","text":"好的，我先读取日志。","createdAt":"2026-12-16T10:00:02.000Z"}
        """))
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )
        #expect(model.historyState == .loading)

        model.load()
        await waitUntil { model.historyState == .loaded }

        #expect(model.items == [
            .userMessage(ChatUserMessage(
                id: "m1",
                text: "帮我看看这个报错",
                createdAt: "2026-12-16T10:00:00.000Z"
            )),
            .assistantMessage(ChatAssistantMessage(
                id: "m2",
                text: "好的，我先读取日志。",
                createdAt: "2026-12-16T10:00:02.000Z"
            )),
        ])
        #expect(model.nextCursor == nil)

        let request = try #require(server.requests.first)
        #expect(server.requests.count == 1)
        #expect(request.httpMethod == "GET")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        let components = try urlComponents(of: request)
        #expect(components.path == "/api/agents/coder/chat/sessions/session-1/messages")
        #expect(components.queryItems == [URLQueryItem(name: "limit", value: "50")])
    }

    @Test func decodesAllDisplayItemTypesAndOptionalFields() async throws {
        let server = StubServer(json: historyBody(items: """
        {"type":"user_message","id":"m1","text":"检查文件","createdAt":"2026-12-16T10:00:00.000Z"},
        {"type":"thinking","id":"m2","text":"先确认目录结构，再定位入口文件。"},
        {"type":"tool_call","id":"m3","name":"read","status":"completed","input":"{\\"path\\":\\"README.md\\"}","output":"# Lime","startedAt":"2026-12-16T10:00:01.000Z","endedAt":"2026-12-16T10:00:02.000Z"},
        {"type":"tool_call","id":"m4","name":"bash","status":"running","input":"{\\"command\\":\\"swift test\\"}"},
        {"type":"assistant_message","id":"m5","text":"完成检查。"},
        {"type":"error","id":"m6","message":"模型请求超时","code":"MODEL_TIMEOUT"},
        {"type":"error","id":"m7","message":"未知错误"}
        """, nextCursor: "cursor-next", running: true))
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await waitUntil { model.historyState == .loaded }

        #expect(model.items == [
            .userMessage(ChatUserMessage(
                id: "m1",
                text: "检查文件",
                createdAt: "2026-12-16T10:00:00.000Z"
            )),
            .thinking(ChatThinkingItem(id: "m2", text: "先确认目录结构，再定位入口文件。")),
            .toolCall(ChatToolCall(
                id: "m3",
                name: "read",
                status: .completed,
                input: "{\"path\":\"README.md\"}",
                output: "# Lime",
                startedAt: "2026-12-16T10:00:01.000Z",
                endedAt: "2026-12-16T10:00:02.000Z"
            )),
            .toolCall(ChatToolCall(
                id: "m4",
                name: "bash",
                status: .running,
                input: "{\"command\":\"swift test\"}",
                output: nil,
                startedAt: nil,
                endedAt: nil
            )),
            .assistantMessage(ChatAssistantMessage(id: "m5", text: "完成检查。", createdAt: nil)),
            .error(ChatErrorItem(id: "m6", message: "模型请求超时", code: "MODEL_TIMEOUT")),
            .error(ChatErrorItem(id: "m7", message: "未知错误", code: nil)),
        ])
        #expect(model.nextCursor == "cursor-next")
    }

    @Test func existingSessionWithNoMessagesLoadsEmpty() async throws {
        let server = StubServer(json: historyBody(items: ""))
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await waitUntil { model.historyState == .loaded }

        #expect(model.sessionId == "session-1")
        #expect(model.items.isEmpty)
        #expect(model.nextCursor == nil)
        #expect(server.requests.count == 1)
    }

    @Test func newSessionSkipsHistoryRequest() async throws {
        let server = StubServer(json: historyBody(items: ""))
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: nil
        )
        #expect(model.historyState == .loaded)

        model.load()
        await Task.yield()

        #expect(model.sessionId == nil)
        #expect(model.items.isEmpty)
        #expect(model.historyState == .loaded)
        #expect(server.requests.isEmpty)
    }

    @Test func firstLoadFailureShowsErrorHintAndRetryRecovers() async throws {
        let server = StubServer(outcome: .failure(URLError(.cannotConnectToHost)))
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await waitUntil { model.historyState == .failed(LoadFailure(message: networkMessage)) }
        #expect(model.historyState == .failed(LoadFailure(message: networkMessage)))

        server.setOutcome(.json(
            #"{"error":{"code":"INTERNAL","message":"历史读取失败","hint":"请稍后重试"}}"#,
            status: 500
        ))
        model.load()
        await waitUntil {
            model.historyState == .failed(LoadFailure(message: "历史读取失败", hint: "请稍后重试"))
        }

        server.setOutcome(.json("not json"))
        model.load()
        await waitUntil {
            model.historyState == .failed(LoadFailure(message: "服务器响应格式错误。", hint: nil))
        }

        server.setOutcome(.json(historyBody(items: """
        {"type":"user_message","id":"m1","text":"重试后的消息","createdAt":"2026-12-16T10:00:00.000Z"}
        """)))
        model.load()
        await waitUntil { model.historyState == .loaded }
        #expect(model.items.map(\.id) == ["m1"])
        #expect(server.requests.count == 4)
    }

    @Test func loadEarlierSendsBeforeAndLimitPrependsDedupedItems() async throws {
        let cursor = "abc+def/ghi="
        let server = StubServer(json: historyBody(items: """
        {"type":"user_message","id":"m4","text":"第四条","createdAt":"2026-12-16T10:00:03.000Z"},
        {"type":"assistant_message","id":"m5","text":"第五条","createdAt":"2026-12-16T10:00:04.000Z"}
        """, nextCursor: cursor, running: true))
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await waitUntil { model.historyState == .loaded }
        #expect(model.nextCursor == cursor)

        server.setOutcome(.json(historyBody(items: """
        {"type":"user_message","id":"m1","text":"第一条","createdAt":"2026-12-16T10:00:00.000Z"},
        {"type":"assistant_message","id":"m2","text":"第二条","createdAt":"2026-12-16T10:00:01.000Z"},
        {"type":"user_message","id":"m4","text":"第四条","createdAt":"2026-12-16T10:00:03.000Z"},
        {"type":"user_message","id":"m1","text":"第一条","createdAt":"2026-12-16T10:00:00.000Z"}
        """, nextCursor: nil, running: false)))
        model.loadEarlier()
        #expect(model.earlierState == .loading)
        await waitUntil { model.nextCursor == nil }

        #expect(model.items.map(\.id) == ["m1", "m2", "m4", "m5"])
        #expect(model.earlierState == .idle)
        #expect(server.requests.count == 2)

        let second = try urlComponents(of: try #require(server.requests.last))
        #expect(second.queryItems == [
            URLQueryItem(name: "limit", value: "50"),
            URLQueryItem(name: "before", value: cursor),
        ])
        #expect(second.percentEncodedQuery?.contains("before=abc%2Bdef%2Fghi%3D") == true)

        model.loadEarlier()
        await Task.yield()
        #expect(server.requests.count == 2)
    }

    @Test func loadEarlierMergesProcessGroupAcrossPageBoundary() async throws {
        let server = StubServer(json: historyBody(items: """
        {"type":"thinking","id":"t-new","text":"当前页思考"},
        {"type":"tool_call","id":"tc-new","name":"bash","status":"completed","startedAt":"2026-12-16T10:00:01.000Z","endedAt":"2026-12-16T10:00:01.700Z"},
        {"type":"assistant_message","id":"a1","text":"回答"}
        """, nextCursor: "page-1"))
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await waitUntil { model.historyState == .loaded }
        #expect(ProcessGroupDerivation.deriveGroups(
            from: model.items,
            running: false
        ).map(\.normalized) == [
            NormalizedProcessGroup(
                itemIds: ["t-new", "tc-new"],
                thinkingCount: 1,
                toolCount: 1,
                duration: "0.7s",
                hasFailure: false,
                activeItemId: nil
            ),
        ])

        server.setOutcome(.json(historyBody(items: """
        {"type":"thinking","id":"t-old","text":"更早页思考"},
        {"type":"tool_call","id":"tc-old","name":"read","status":"completed","startedAt":"2026-12-16T10:00:00.000Z","endedAt":"2026-12-16T10:00:00.500Z"}
        """)))
        model.loadEarlier()
        await waitUntil { model.nextCursor == nil }
        #expect(model.earlierState == .idle)

        let rows = ProcessGroupDerivation.deriveRows(from: model.items, running: false)
        #expect(rows.map(\.id) == ["process-group:t-old", "item:a1"])
        guard case .processGroup(let group) = rows[0] else {
            Issue.record("expected merged process group")
            return
        }
        #expect(group.normalized == NormalizedProcessGroup(
            itemIds: ["t-old", "tc-old", "t-new", "tc-new"],
            thinkingCount: 2,
            toolCount: 2,
            duration: "1.7s",
            hasFailure: false,
            activeItemId: nil
        ))
    }

    @Test func loadEarlierFailureShowsErrorAndRetryRecovers() async throws {
        let server = StubServer(json: historyBody(items: """
        {"type":"user_message","id":"m2","text":"较新的消息","createdAt":"2026-12-16T10:00:01.000Z"}
        """, nextCursor: "c1"))
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await waitUntil { model.historyState == .loaded }

        server.setOutcome(.failure(URLError(.cannotConnectToHost)))
        model.loadEarlier()
        #expect(model.earlierState == .loading)
        await waitUntil { model.earlierState == .failed(LoadFailure(message: networkMessage)) }
        #expect(model.items.map(\.id) == ["m2"])
        #expect(model.nextCursor == "c1")
        #expect(model.historyState == .loaded)

        server.setOutcome(.json(historyBody(items: """
        {"type":"user_message","id":"m1","text":"更早的消息","createdAt":"2026-12-16T10:00:00.000Z"}
        """)))
        model.loadEarlier()
        await waitUntil { model.earlierState == .idle && model.nextCursor == nil }

        #expect(model.items.map(\.id) == ["m1", "m2"])
        #expect(server.requests.count == 3)
    }

    @Test func switchingSessionCancelsInFlightLoad() async throws {
        let server = StubServer(outcome: .pending)
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await server.waitForRequestCount(1)
        #expect(model.historyState == .loading)

        server.setOutcome(.json(historyBody(items: """
        {"type":"user_message","id":"new-1","text":"新会话消息","createdAt":"2026-12-16T10:00:00.000Z"}
        """)))
        model.switchSession(to: "session-2")
        await server.waitForCancelledCount(1)
        await waitUntil { model.historyState == .loaded && model.items.map(\.id) == ["new-1"] }

        #expect(model.sessionId == "session-2")
        #expect(model.items == [
            .userMessage(ChatUserMessage(
                id: "new-1",
                text: "新会话消息",
                createdAt: "2026-12-16T10:00:00.000Z"
            )),
        ])
        #expect(server.requests.count == 2)
        let paths = try server.requests.map { try urlComponents(of: $0).path }
        #expect(paths == [
            "/api/agents/coder/chat/sessions/session-1/messages",
            "/api/agents/coder/chat/sessions/session-2/messages",
        ])
    }

    @Test func switchingSessionDiscardsStaleEarlierLoad() async throws {
        let server = StubServer(json: historyBody(items: """
        {"type":"user_message","id":"old-2","text":"旧会话消息","createdAt":"2026-12-16T10:00:01.000Z"}
        """, nextCursor: "c1"))
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await waitUntil { model.historyState == .loaded }

        server.setOutcome(.pending)
        model.loadEarlier()
        await server.waitForRequestCount(2)
        #expect(model.earlierState == .loading)

        server.setOutcome(.json(historyBody(items: """
        {"type":"user_message","id":"new-1","text":"新会话消息","createdAt":"2026-12-16T10:00:00.000Z"}
        """)))
        model.switchSession(to: "session-2")
        await server.waitForCancelledCount(1)
        await waitUntil { model.historyState == .loaded && model.items.map(\.id) == ["new-1"] }

        #expect(model.sessionId == "session-2")
        #expect(model.earlierState == .idle)
        #expect(model.nextCursor == nil)
        #expect(model.items.map(\.id) == ["new-1"])
        #expect(server.requests.count == 3)
    }

    @Test func switchingSessionIgnoresOldResponseThatWasAlreadyReady() async throws {
        let server = StubServer(json: historyBody(items: """
        {"type":"user_message","id":"old-1","text":"旧会话消息","createdAt":"2026-12-16T10:00:00.000Z"}
        """))
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await server.waitForRequestCount(1)
        server.setOutcome(.json(historyBody(items: """
        {"type":"user_message","id":"new-1","text":"新会话消息","createdAt":"2026-12-16T10:00:00.000Z"}
        """)))
        model.switchSession(to: "session-2")
        await waitUntil { model.historyState == .loaded && model.items.map(\.id) == ["new-1"] }
        try? await Task.sleep(for: .milliseconds(20))

        #expect(model.sessionId == "session-2")
        #expect(model.items.map(\.id) == ["new-1"])
        #expect(model.items.contains(where: { $0.id == "old-1" }) == false)
        #expect(server.requests.count == 2)
    }

    @Test func cancellingOnLeaveCancelsInFlightHistoryRequest() async throws {
        let server = StubServer(outcome: .pending)
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await server.waitForRequestCount(1)
        model.cancel()
        await server.waitForCancelledCount(1)

        #expect(server.requests.count == 1)
    }

    @Test func unauthorizedDuringHistoryLoadLogsOutGlobally() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌已失效"}}"#,
            status: 401
        )
        let tokenStore = FakeTokenStore(tokens: [baseAddress: "secret-token"])
        let app = makeApp(server: server, tokenStore: tokenStore)
        let home = try #require(app.home)
        let model = ChatModel(
            connection: home.connection,
            agentId: "coder",
            sessionId: "session-1"
        )

        model.load()
        await waitUntil { app.route == .login }

        #expect(app.home == nil)
        #expect(tokenStore.tokens[baseAddress] == nil)
        #expect(app.registry.savedServers == [SavedServer(address: baseAddress, needsRelogin: true)])
        #expect(model.historyState == .loading)
    }
}
