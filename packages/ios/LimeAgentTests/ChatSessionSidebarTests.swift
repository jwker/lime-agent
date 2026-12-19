import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Chat session sidebar and menu")
struct ChatSessionSidebarTests {
    private let baseAddress = "http://192.168.1.20:8787"

    private func makeConnection(server: StubServer) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            addressStore: FakeAddressStore(address: baseAddress),
            session: server.makeSession()
        )
    }

    private func makeApp(server: StubServer) -> AppModel {
        AppModel(
            tokenStore: FakeTokenStore(stored: "secret-token"),
            addressStore: FakeAddressStore(address: baseAddress),
            session: server.makeSession()
        )
    }

    private let sessionsJSON = #"""
    {"sessions":[
      {"id":"s1","name":"排查构建失败","createdAt":"2026-12-17T09:00:00.000Z","running":true,"agent":{"id":"coder","name":"代码助手"}},
      {"id":"s2","name":"重构登录流程","createdAt":"2026-12-16T08:30:00.000Z","running":false,"agent":{"id":"coder","name":"代码助手"}}
    ]}
    """#

    private let expectedSessions = [
        ChatSessionSummary(
            id: "s1",
            name: "排查构建失败",
            createdAt: "2026-12-17T09:00:00.000Z",
            running: true,
            agent: AgentTarget(id: "coder", name: "代码助手")
        ),
        ChatSessionSummary(
            id: "s2",
            name: "重构登录流程",
            createdAt: "2026-12-16T08:30:00.000Z",
            running: false,
            agent: AgentTarget(id: "coder", name: "代码助手")
        ),
    ]

    // MARK: - Agent session list model

    @Test func agentSessionsLoadsCurrentAgentSessionsWithBearerToken() async throws {
        let server = StubServer(json: sessionsJSON)
        let connection = makeConnection(server: server)
        let model = SessionListModel(connection: connection, agentId: "coder")
        #expect(model.state == .loading)

        await model.load()

        #expect(model.state == .loaded(expectedSessions))
        let request = try #require(server.requests.first)
        #expect(server.requests.count == 1)
        #expect(request.httpMethod == "GET")
        #expect(request.url?.absoluteString == "\(baseAddress)/api/agents/coder/chat/sessions")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
    }

    @Test func agentSessionsRemainsLoadingWhileRequestIsPending() async throws {
        let server = StubServer(outcome: .pending)
        let model = SessionListModel(
            connection: makeConnection(server: server),
            agentId: "coder"
        )

        let task = Task { await model.load() }
        await server.waitForRequestCount(1)
        #expect(model.state == .loading)

        task.cancel()
        await task.value
    }

    @Test func agentSessionsFailureShowsHintAndRetryRecovers() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"INTERNAL","message":"会话列表读取失败","hint":"请检查会话目录权限"}}"#,
            status: 500
        )
        let model = SessionListModel(
            connection: makeConnection(server: server),
            agentId: "coder"
        )

        await model.load()
        #expect(model.state == .failed(
            LoadFailure(message: "会话列表读取失败", hint: "请检查会话目录权限")
        ))

        server.setOutcome(.json(sessionsJSON))
        await model.load()

        #expect(model.state == .loaded(expectedSessions))
        #expect(server.requests.count == 2)
    }

    @Test func agentSessionsEmptyResponseLoadsEmpty() async throws {
        let server = StubServer(json: #"{"sessions":[]}"#)
        let model = SessionListModel(
            connection: makeConnection(server: server),
            agentId: "coder"
        )

        await model.load()

        #expect(model.state == .loaded([]))
    }

    @Test func agentSessionsRefreshKeepsListWhilePendingAndReplacesIt() async throws {
        let server = StubServer(json: sessionsJSON)
        let model = SessionListModel(
            connection: makeConnection(server: server),
            agentId: "coder"
        )

        await model.load()
        let previousState = model.state

        server.setOutcome(.pending)
        let refreshTask = Task { await model.refresh() }
        await server.waitForRequestCount(2)
        #expect(model.state == previousState)
        refreshTask.cancel()
        await refreshTask.value

        server.setOutcome(.json(#"""
        {"sessions":[{"id":"s3","name":"新会话","createdAt":"2026-12-18T10:00:00.000Z","running":false,"agent":{"id":"coder","name":"代码助手"}}]}
        """#))
        await model.refresh()

        #expect(model.state == .loaded([
            ChatSessionSummary(
                id: "s3",
                name: "新会话",
                createdAt: "2026-12-18T10:00:00.000Z",
                running: false,
                agent: AgentTarget(id: "coder", name: "代码助手")
            ),
        ]))
        #expect(server.requests.count == 3)
    }

    @Test func sidebarRefreshFailureDoesNotClearCurrentChat() async throws {
        let stub = ChatStub()
        stub.setHistoryResponse(#"{"items":[{"type":"user_message","id":"u1","text":"当前会话消息","createdAt":"2026-12-18T10:00:00.000Z"}],"running":false}"#)
        stub.setAgentSessionsResponse(sessionsJSON)
        let connection = makeConnection(server: stub.server)
        let chatModel = ChatModel(connection: connection, agentId: "coder", sessionId: "s1")
        chatModel.load()
        await waitUntil { chatModel.historyState == .loaded }
        let sidebar = SessionListModel(connection: connection, agentId: "coder")
        await sidebar.load()
        #expect(sidebar.state == .loaded(expectedSessions))

        stub.enqueueAgentSessions(.failure(URLError(.cannotConnectToHost)))
        await sidebar.refresh()

        #expect(sidebar.state == .failed(
            LoadFailure(message: "无法连接服务器，请确认 lime serve 正在运行。")
        ))
        #expect(chatModel.sessionId == "s1")
        #expect(chatModel.historyState == .loaded)
        #expect(chatModel.items.map(\.id) == ["u1"])
        #expect(chatModel.items == [
            .userMessage(ChatUserMessage(
                id: "u1",
                text: "当前会话消息",
                createdAt: "2026-12-18T10:00:00.000Z"
            )),
        ])
        #expect(stub.agentSessionRequests.count == 2)
    }

    // MARK: - Session switching

    @Test func switchingToSidebarSessionCancelsPollingAndLoadsTargetHistory() async throws {
        let stub = ChatStub()
        let clock = ManualPollClock()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: "s1",
            pollClock: clock
        )
        stub.enqueueHistory(
            #"{"items":[{"type":"user_message","id":"u1","text":"旧会话","createdAt":"2026-12-18T10:00:00.000Z"}],"running":true}"#
        )
        model.load()
        await waitUntil { model.isRunning && model.historyState == .loaded && clock.pendingCount == 1 }

        stub.enqueueAgentSessions(.pending)
        let sidebar = SessionListModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder"
        )
        let sidebarTask = Task { await sidebar.load() }
        await stub.server.waitForRequestCount(2)
        #expect(sidebar.state == .loading)
        #expect(model.isRunning)

        stub.enqueueHistory(
            #"{"items":[{"type":"assistant_message","id":"a2","text":"目标会话回答"}],"running":false}"#
        )
        model.switchSession(to: "s2")

        await waitUntil {
            model.sessionId == "s2"
                && model.historyState == .loaded
                && model.items.map(\.id) == ["a2"]
        }
        #expect(!model.isRunning)
        #expect(clock.pendingCount == 0)
        #expect(stub.historyRequests.last?.url?.path == "/api/agents/coder/chat/sessions/s2/messages")
        #expect(sidebar.state == .loading)

        sidebarTask.cancel()
        await sidebarTask.value
    }

    @Test func switchingToNewSessionResetsChatStateWithoutSessionID() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: "s1"
        )
        stub.enqueueHistory(
            #"{"items":[{"type":"assistant_message","id":"a1","text":"旧内容"}],"running":false}"#
        )
        model.load()
        await waitUntil { model.historyState == .loaded && model.items.map(\.id) == ["a1"] }

        model.switchSession(to: nil)

        #expect(model.sessionId == nil)
        #expect(model.historyState == .loaded)
        #expect(model.items.isEmpty)
        #expect(stub.historyRequests.count == 1)
    }

    // MARK: - Navigation and menu

    @Test func sidebarSelectionReplacesCurrentChatRouteAndNewSessionClearsSessionID() async throws {
        let server = StubServer(json: #"{"sessions":[]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)
        home.sessionsPath = [.chat(
            agentId: "coder",
            agentName: "代码助手",
            sessionId: "s1"
        )]

        home.switchChatSession(to: .chat(
            agentId: "coder",
            agentName: "代码助手",
            sessionId: "s2"
        ))
        #expect(home.sessionsPath == [.chat(
            agentId: "coder",
            agentName: "代码助手",
            sessionId: "s2"
        )])

        home.switchChatSession(to: .chat(
            agentId: "coder",
            agentName: "代码助手",
            sessionId: nil
        ))
        #expect(home.sessionsPath == [.chat(
            agentId: "coder",
            agentName: "代码助手",
            sessionId: nil
        )])
    }

    @Test func chatMenuOpensAgentDetailOnSessionsStack() async throws {
        let server = StubServer(json: #"{"sessions":[]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)
        home.selectedTab = .sessions
        home.sessionsPath = [.chat(
            agentId: "coder",
            agentName: "代码助手",
            sessionId: "s1"
        )]
        home.agentsPath = [.detail(agentId: "writer", agentName: "文档编辑")]

        home.showAgentDetail(agentId: "coder", agentName: "代码助手")

        #expect(home.selectedTab == .sessions)
        #expect(home.agentsPath == [
            .detail(agentId: "writer", agentName: "文档编辑"),
        ])
        #expect(home.sessionsPath == [
            .chat(agentId: "coder", agentName: "代码助手", sessionId: "s1"),
            .detail(agentId: "coder", agentName: "代码助手"),
        ])
    }
}
