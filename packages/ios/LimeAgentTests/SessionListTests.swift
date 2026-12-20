import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Session list and agent picker")
struct SessionListTests {
    private let baseAddress = "http://192.168.1.20:8787"
    private let networkMessage = "无法连接服务器，请确认 lime serve 正在运行。"
    private let expiredNotice = "登录已失效，请重新输入访问令牌。"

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

    private func sessionsBody(_ entries: [(id: String, name: String, createdAt: String, running: Bool, agentId: String, agentName: String)]) -> String {
        let rows = entries.map { entry in
            """
            {"id":"\(entry.id)","name":"\(entry.name)","createdAt":"\(entry.createdAt)","running":\(entry.running),"agent":{"id":"\(entry.agentId)","name":"\(entry.agentName)"}}
            """
        }
        .joined(separator: ",")
        return "{\"sessions\":[\(rows)]}"
    }

    @Test func loadsCrossAgentSessionsWithBearerToken() async throws {
        let body = """
        {"sessions":[{"id":"s-1","name":"对比 RSS 阅读器方案","createdAt":"2026-12-16T00:00:00.000Z","running":true,"agent":{"id":"research","name":"研究助理"}},{"id":"s-2","name":"重构登录鉴权中间件","createdAt":"2026-12-15T10:00:00.000Z","running":false,"agent":{"id":"coder","name":"代码助手"}}]}
        """
        let server = StubServer(json: body)
        let app = makeApp(server: server)
        let home = try #require(app.home)
        #expect(home.sessionList.state == .loading)

        await home.sessionList.load()

        let expected = [
            ChatSessionSummary(
                id: "s-1",
                name: "对比 RSS 阅读器方案",
                createdAt: "2026-12-16T00:00:00.000Z",
                running: true,
                agent: AgentTarget(id: "research", name: "研究助理")
            ),
            ChatSessionSummary(
                id: "s-2",
                name: "重构登录鉴权中间件",
                createdAt: "2026-12-15T10:00:00.000Z",
                running: false,
                agent: AgentTarget(id: "coder", name: "代码助手")
            ),
        ]
        #expect(home.sessionList.state == .loaded(expected))

        let request = try #require(server.requests.first)
        #expect(server.requests.count == 1)
        #expect(request.url?.absoluteString == "\(baseAddress)/api/chat/sessions")
        #expect(request.httpMethod == "GET")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
    }

    @Test func groupsRunningFirstThenRecentPreservingServerOrder() async throws {
        let body = sessionsBody([
            ("r-1", "最近一", "2026-12-16T00:00:00.000Z", false, "coder", "代码助手"),
            ("a-1", "运行一", "2026-12-15T11:00:00.000Z", true, "research", "研究助理"),
            ("r-2", "最近二", "2026-12-15T10:00:00.000Z", false, "writer", "文档编辑"),
            ("a-2", "运行二", "2026-12-15T09:00:00.000Z", true, "coder", "代码助手"),
        ])
        let server = StubServer(json: body)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.sessionList.load()

        let groups = home.sessionList.groups
        #expect(groups.map(\.kind) == [.running, .recent])
        #expect(groups.map(\.title) == ["进行中", nil])
        #expect(groups.map { $0.sessions.map(\.id) } == [["a-1", "a-2"], ["r-1", "r-2"]])
    }

    @Test func groupsOmitEmptyGroups() async throws {
        let recentOnly = sessionsBody([
            ("r-1", "最近一", "2026-12-16T00:00:00.000Z", false, "coder", "代码助手"),
        ])
        let recentServer = StubServer(json: recentOnly)
        let recentApp = makeApp(server: recentServer)
        let recentHome = try #require(recentApp.home)
        await recentHome.sessionList.load()
        #expect(recentHome.sessionList.groups.map(\.kind) == [.recent])

        let runningOnly = sessionsBody([
            ("a-1", "运行一", "2026-12-16T00:00:00.000Z", true, "coder", "代码助手"),
        ])
        let runningServer = StubServer(json: runningOnly)
        let runningApp = makeApp(server: runningServer)
        let runningHome = try #require(runningApp.home)
        await runningHome.sessionList.load()
        #expect(runningHome.sessionList.groups.map(\.kind) == [.running])
    }

    @Test func remainsLoadingWhileRequestIsPending() async throws {
        let server = StubServer(outcome: .pending)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        let task = Task { await home.sessionList.load() }
        await server.waitForRequestCount(1)
        #expect(home.sessionList.state == .loading)

        task.cancel()
        await task.value
    }

    @Test func failureShowsErrorAndRetryRecovers() async throws {
        let server = StubServer(outcome: .failure(URLError(.cannotConnectToHost)))
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.sessionList.load()
        #expect(home.sessionList.state == .failed(LoadFailure(message: networkMessage)))

        server.setOutcome(.json(sessionsBody([
            ("s-1", "恢复的会话", "2026-12-16T00:00:00.000Z", false, "coder", "代码助手"),
        ])))
        await home.sessionList.load()

        #expect(home.sessionList.state == .loaded([
            ChatSessionSummary(
                id: "s-1",
                name: "恢复的会话",
                createdAt: "2026-12-16T00:00:00.000Z",
                running: false,
                agent: AgentTarget(id: "coder", name: "代码助手")
            ),
        ]))
        #expect(server.requests.count == 2)
    }

    @Test func failureSurfacesServerErrorHintAndInvalidResponseMessages() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"INTERNAL","message":"会话列表读取失败","hint":"请稍后重试"}}"#,
            status: 500
        )
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.sessionList.load()
        #expect(home.sessionList.state == .failed(LoadFailure(message: "会话列表读取失败", hint: "请稍后重试")))

        server.setOutcome(.json("not json"))
        await home.sessionList.load()
        #expect(home.sessionList.state == .failed(LoadFailure(message: "服务器响应格式错误。", hint: nil)))
    }

    @Test func emptyResponseLoadsAsEmptyList() async throws {
        let server = StubServer(json: #"{"sessions":[]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.sessionList.load()

        #expect(home.sessionList.state == .loaded([]))
        #expect(home.sessionList.groups.isEmpty)
    }

    @Test func cancelledAutoLoadRetriesWhenViewAppearsAgain() async throws {
        let server = StubServer(outcome: .pending)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        let first = Task { await home.sessionList.loadIfNeeded() }
        await server.waitForRequestCount(1)
        first.cancel()
        await first.value
        #expect(home.sessionList.state == .loading)

        server.setOutcome(.json(sessionsBody([
            ("s-1", "恢复的会话", "2026-12-16T00:00:00.000Z", false, "coder", "代码助手"),
        ])))
        await home.sessionList.loadIfNeeded()

        #expect(home.sessionList.state == .loaded([
            ChatSessionSummary(
                id: "s-1",
                name: "恢复的会话",
                createdAt: "2026-12-16T00:00:00.000Z",
                running: false,
                agent: AgentTarget(id: "coder", name: "代码助手")
            ),
        ]))
        #expect(server.requests.count == 2)
    }

    @Test func refreshRequestsSessionsAgainAndReplacesList() async throws {
        let server = StubServer(json: sessionsBody([
            ("s-1", "旧会话", "2026-12-16T00:00:00.000Z", false, "coder", "代码助手"),
        ]))
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.sessionList.load()
        #expect(home.sessionList.groups.first?.sessions.map(\.id) == ["s-1"])

        server.setOutcome(.json(sessionsBody([
            ("s-1", "旧会话", "2026-12-16T00:00:00.000Z", false, "coder", "代码助手"),
            ("s-2", "新会话", "2026-12-17T00:00:00.000Z", true, "coder", "代码助手"),
        ])))
        await home.sessionList.refresh()

        #expect(home.sessionList.state == .loaded([
            ChatSessionSummary(
                id: "s-1",
                name: "旧会话",
                createdAt: "2026-12-16T00:00:00.000Z",
                running: false,
                agent: AgentTarget(id: "coder", name: "代码助手")
            ),
            ChatSessionSummary(
                id: "s-2",
                name: "新会话",
                createdAt: "2026-12-17T00:00:00.000Z",
                running: true,
                agent: AgentTarget(id: "coder", name: "代码助手")
            ),
        ]))
        #expect(server.requests.count == 2)
    }

    @Test func unauthorizedDuringSessionLoadLogsOutGlobally() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"UNAUTHORIZED","message":"令牌已失效"}}"#,
            status: 401
        )
        let tokenStore = FakeTokenStore(tokens: [baseAddress: "secret-token"])
        let app = makeApp(server: server, tokenStore: tokenStore)
        let home = try #require(app.home)

        await home.sessionList.load()

        #expect(app.route == .login)
        #expect(app.home == nil)
        #expect(tokenStore.tokens[baseAddress] == nil)
        #expect(app.registry.savedServers == [SavedServer(address: baseAddress, needsRelogin: true)])
        #expect(app.login.noticeMessage == expiredNotice)
    }

    @Test func pickerLoadsAgentsWithBearerToken() async throws {
        let body = """
        {"agents":[{"id":"research","name":"研究助理","description":"检索资料、对比方案并整理结论","model":"sonnet"},{"id":"coder","name":"代码助手","description":"阅读仓库、修改代码并运行测试","model":"opus"}]}
        """
        let server = StubServer(json: body)
        let app = makeApp(server: server)
        let home = try #require(app.home)
        #expect(home.agentPicker.state == .loading)

        await home.agentPicker.load()

        #expect(home.agentPicker.state == .loaded([
            AgentSummary(id: "research", name: "研究助理", description: "检索资料、对比方案并整理结论", model: "sonnet"),
            AgentSummary(id: "coder", name: "代码助手", description: "阅读仓库、修改代码并运行测试", model: "opus"),
        ]))
        let request = try #require(server.requests.first)
        #expect(server.requests.count == 1)
        #expect(request.url?.absoluteString == "\(baseAddress)/api/agents")
        #expect(request.httpMethod == "GET")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
    }

    @Test func pickerRemainsLoadingWhileRequestIsPending() async throws {
        let server = StubServer(outcome: .pending)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        let task = Task { await home.agentPicker.load() }
        await server.waitForRequestCount(1)
        #expect(home.agentPicker.state == .loading)

        task.cancel()
        await task.value
    }

    @Test func pickerFailureShowsErrorAndRetryRecovers() async throws {
        let server = StubServer(outcome: .failure(URLError(.cannotConnectToHost)))
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.agentPicker.load()
        #expect(home.agentPicker.state == .failed(LoadFailure(message: networkMessage)))

        server.setOutcome(.json(
            #"{"agents":[{"id":"writer","name":"文档编辑","description":"润色与结构化中文长文","model":"haiku"}]}"#
        ))
        await home.agentPicker.load()

        #expect(home.agentPicker.state == .loaded([
            AgentSummary(id: "writer", name: "文档编辑", description: "润色与结构化中文长文", model: "haiku"),
        ]))
        #expect(server.requests.count == 2)
    }

    @Test func pickerFailureSurfacesServerErrorHint() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"INTERNAL","message":"Agent 列表读取失败","hint":"请稍后重试"}}"#,
            status: 500
        )
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.agentPicker.load()

        #expect(home.agentPicker.state == .failed(LoadFailure(message: "Agent 列表读取失败", hint: "请稍后重试")))
    }

    @Test func pickerEmptyResponseLoadsAsEmptyList() async throws {
        let server = StubServer(json: #"{"agents":[]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.agentPicker.load()

        #expect(home.agentPicker.state == .loaded([]))
    }

    @Test func selectingAgentDismissesPickerAndNavigatesToNewSession() async throws {
        let server = StubServer(json: #"{"agents":[]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)
        home.openAgentPicker()
        #expect(home.isAgentPickerPresented == true)

        home.selectAgent(AgentSummary(
            id: "writer",
            name: "文档编辑",
            description: "润色与结构化中文长文",
            model: "sonnet"
        ))

        #expect(home.isAgentPickerPresented == false)
        #expect(home.selectedTab == .sessions)
        #expect(home.sessionsPath == [
            .chat(agentId: "writer", agentName: "文档编辑", sessionId: nil),
        ])
    }

    @Test func openingSessionNavigatesWithAgentAndSessionID() async throws {
        let server = StubServer(json: #"{"sessions":[]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        home.openSession(ChatSessionSummary(
            id: "session-1",
            name: "重构登录鉴权中间件",
            createdAt: "2026-12-15T09:00:00.000Z",
            running: false,
            agent: AgentTarget(id: "coder", name: "代码助手")
        ))

        #expect(home.sessionsPath == [
            .chat(agentId: "coder", agentName: "代码助手", sessionId: "session-1"),
        ])
    }

    @Test func pickerGoToAgentsDismissesAndSwitchesTab() async throws {
        let server = StubServer(json: #"{"agents":[]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)
        home.openAgentPicker()

        home.goToAgents()

        #expect(home.isAgentPickerPresented == false)
        #expect(home.selectedTab == .agents)
    }
}

@MainActor
@Suite("Session rename")
struct SessionRenameTests {
    private let baseAddress = "http://192.168.1.20:8787"

    private func makeConnection(server: StubServer) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            session: server.makeSession()
        )
    }

    private func sessionsBody(_ rows: String) -> String {
        "{\"sessions\":[\(rows)]}"
    }

    private func renameResponseJSON(
        id: String,
        name: String,
        nameSource: String = "custom",
        running: Bool = false
    ) -> String {
        """
        {"session":{"id":"\(id)","name":"\(name)","nameSource":"\(nameSource)","createdAt":"2026-12-16T10:00:00.000Z","running":\(running)}}
        """
    }

    private let initialRows = """
    {"id":"s1","name":"第一个会话","nameSource":"custom","createdAt":"2026-12-16T10:00:00.000Z","running":false,"agent":{"id":"coder","name":"代码助手"}},
    {"id":"s2","name":"第二个会话","nameSource":"default","createdAt":"2026-12-15T10:00:00.000Z","running":false,"agent":{"id":"coder","name":"代码助手"}},
    {"id":"s3","name":"旧版会话","createdAt":"2026-12-14T10:00:00.000Z","running":false,"agent":{"id":"coder","name":"代码助手"}}
    """

    @Test func decodesNameSourceCustomDefaultAndMissing() async throws {
        let server = StubServer(json: sessionsBody(initialRows))
        let model = SessionListModel(connection: makeConnection(server: server))

        await model.load()

        guard case .loaded(let sessions) = model.state else {
            Issue.record("Expected loaded sessions")
            return
        }
        #expect(sessions.map(\.nameSource) == [.custom, .default, .default])
    }

    @Test func renameSendsPatchWithNormalizedNameAndUpdatesListInPlace() async throws {
        let server = StubServer(json: sessionsBody(initialRows))
        let model = SessionListModel(
            connection: makeConnection(server: server),
            agentId: "coder"
        )
        await model.load()
        guard case .loaded(let before) = model.state else {
            Issue.record("Expected loaded sessions")
            return
        }
        let target = try #require(before.first { $0.id == "s2" })

        server.setOutcome(.json(renameResponseJSON(
            id: "s2",
            name: "新名称",
            nameSource: "custom"
        )))
        let succeeded = await model.renameSession(target, to: "  新   名称  ")

        #expect(succeeded)
        #expect(model.renameError == nil)
        #expect(server.requests.count == 2)
        let request = server.requests[1]
        #expect(request.httpMethod == "PATCH")
        #expect(request.url?.path == "/api/agents/coder/chat/sessions/s2")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        let body = try requestBodyJSON(request)
        #expect(body["name"] as? String == "新 名称")

        guard case .loaded(let after) = model.state else {
            Issue.record("Expected loaded sessions")
            return
        }
        #expect(after.map(\.id) == ["s1", "s2", "s3"])
        #expect(after.map(\.name) == ["第一个会话", "新名称", "旧版会话"])
        #expect(after.map(\.nameSource) == [.custom, .custom, .default])
        #expect(after[1].createdAt == target.createdAt)
        #expect(after[1].agent == target.agent)
    }

    @Test func unchangedAndInvalidNamesDoNotSendRequest() async throws {
        let server = StubServer(json: sessionsBody(initialRows))
        let model = SessionListModel(
            connection: makeConnection(server: server),
            agentId: "coder"
        )
        await model.load()
        guard case .loaded(let initial) = model.state else {
            Issue.record("Expected loaded sessions")
            return
        }
        let target = try #require(initial.first { $0.id == "s2" })

        let unchanged = await model.renameSession(target, to: "  第二个会话  ")
        #expect(unchanged)
        #expect(server.requests.count == 1)
        #expect(model.renameError == nil)

        let empty = await model.renameSession(target, to: "  \n\t ")
        #expect(!empty)
        #expect(server.requests.count == 1)
        #expect(model.renameError?.message == "会话名称不能为空。")

        let tooLong = await model.renameSession(target, to: String(repeating: "字", count: 81))
        #expect(!tooLong)
        #expect(server.requests.count == 1)
        #expect(model.renameError?.message == "会话名称不能超过 80 个字符。")
        #expect(model.state == .loaded(initial))
    }

    @Test func renameFailureKeepsOldValueAndExposesError() async throws {
        let server = StubServer(json: sessionsBody(initialRows))
        let model = SessionListModel(
            connection: makeConnection(server: server),
            agentId: "coder"
        )
        await model.load()
        guard case .loaded(let initial) = model.state else {
            Issue.record("Expected loaded sessions")
            return
        }
        let target = try #require(initial.first { $0.id == "s2" })

        server.setOutcome(.json(
            #"{"error":{"code":"INTERNAL","message":"保存会话名称失败","hint":"请稍后重试"}}"#,
            status: 500
        ))
        let succeeded = await model.renameSession(target, to: "失败的新名称")

        #expect(!succeeded)
        #expect(model.state == .loaded(initial))
        #expect(model.renameError == LoadFailure(message: "保存会话名称失败", hint: "请稍后重试"))
    }

    @Test func restoreDefaultSendsNullAndUpdatesNameSource() async throws {
        let server = StubServer(json: sessionsBody(initialRows))
        let model = SessionListModel(
            connection: makeConnection(server: server),
            agentId: "coder"
        )
        await model.load()
        guard case .loaded(let before) = model.state else {
            Issue.record("Expected loaded sessions")
            return
        }
        let target = try #require(before.first { $0.id == "s1" })

        server.setOutcome(.json(renameResponseJSON(
            id: "s1",
            name: "默认名称",
            nameSource: "default"
        )))
        let succeeded = await model.renameSession(target, to: nil)

        #expect(succeeded)
        let request = try #require(server.requests.last)
        #expect(request.httpMethod == "PATCH")
        #expect(request.url?.path == "/api/agents/coder/chat/sessions/s1")
        let body = try requestBodyJSON(request)
        #expect(body.keys.contains("name"))
        #expect(body["name"] is NSNull)

        guard case .loaded(let after) = model.state else {
            Issue.record("Expected loaded sessions")
            return
        }
        #expect(after.map(\.id) == ["s1", "s2", "s3"])
        #expect(after[0].name == "默认名称")
        #expect(after[0].nameSource == .default)
    }

    @Test func renameInSidebarSyncsSharedHomeListKeepingOrder() async throws {
        let server = StubServer(json: sessionsBody(initialRows))
        let connection = makeConnection(server: server)
        let home = SessionListModel(connection: connection)
        await home.load()
        let sidebar = SessionListModel(
            connection: connection,
            agentId: "coder",
            onSessionRenamed: { updated in
                home.applyRenamedSession(updated)
            }
        )
        await sidebar.load()
        guard case .loaded(let sidebarSessions) = sidebar.state else {
            Issue.record("Expected loaded sidebar sessions")
            return
        }
        let target = try #require(sidebarSessions.first { $0.id == "s2" })

        server.setOutcome(.json(renameResponseJSON(
            id: "s2",
            name: "共享新名称",
            nameSource: "custom"
        )))
        let succeeded = await sidebar.renameSession(target, to: "共享新名称")

        #expect(succeeded)
        guard case .loaded(let homeSessions) = home.state else {
            Issue.record("Expected loaded home sessions")
            return
        }
        #expect(homeSessions.map(\.id) == ["s1", "s2", "s3"])
        #expect(homeSessions[1].name == "共享新名称")
        #expect(homeSessions[1].nameSource == .custom)
    }
}
