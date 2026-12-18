import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Agents list and detail")
struct AgentListDetailTests {
    private let baseAddress = "http://192.168.1.20:8787"
    private let networkMessage = "无法连接服务器，请确认 lime serve 正在运行。"

    private func makeApp(
        server: StubServer,
        tokenStore: FakeTokenStore = FakeTokenStore(stored: "secret-token"),
        addressStore: FakeAddressStore = FakeAddressStore(address: "http://192.168.1.20:8787")
    ) -> AppModel {
        AppModel(
            tokenStore: tokenStore,
            addressStore: addressStore,
            session: server.makeSession()
        )
    }

    private func detailBody(
        config: String,
        unknownFields: String = "{}",
        warnings: String = "[]"
    ) -> String {
        #"{"agent":{"config":\#(config),"unknownFields":\#(unknownFields),"warnings":\#(warnings)}}"#
    }

    private let fullConfig = #"""
    {
      "id": "research",
      "name": "研究助理",
      "description": "检索资料、对比方案并整理结论",
      "model": "sonnet",
      "thinking": "high",
      "tools": ["web_search", "read_file"],
      "prompt": "你是一名严谨的研究助理。\n先列依据再给结论。",
      "promptMode": "append",
      "extensions": ["/Users/demo/extensions"],
      "skills": ["/Users/demo/skills"],
      "kind": "conversational",
      "runtime": "pi-sdk",
      "inputSchema": {
        "type": "object",
        "properties": {
          "topic": {"type": "string"}
        },
        "required": ["topic"]
      },
      "outputSchema": {
        "type": "object",
        "properties": {
          "summary": {"type": "string"}
        }
      }
    }
    """#

    private let minimalConfig = #"""
    {
      "id": "writer",
      "name": "文档编辑",
      "description": "",
      "model": "haiku",
      "thinking": "off",
      "tools": [],
      "prompt": "",
      "promptMode": "replace",
      "extensions": [],
      "skills": [],
      "kind": "tool",
      "runtime": "command"
    }
    """#

    // MARK: - Agents list

    @Test func agentsListLoadsWithBearerTokenAndMapsRows() async throws {
        let server = StubServer(json: #"""
        {"agents":[{"id":"research","name":"研究助理","description":"检索资料、对比方案并整理结论","model":"sonnet"},{"id":"coder","name":"代码助手","description":"阅读仓库、修改代码并运行测试","model":"opus"}]}
        """#)
        let app = makeApp(server: server)
        let home = try #require(app.home)
        #expect(home.agentsList.state == .loading)

        await home.agentsList.load()

        #expect(home.agentsList.state == .loaded([
            AgentSummary(
                id: "research",
                name: "研究助理",
                description: "检索资料、对比方案并整理结论",
                model: "sonnet"
            ),
            AgentSummary(
                id: "coder",
                name: "代码助手",
                description: "阅读仓库、修改代码并运行测试",
                model: "opus"
            ),
        ]))
        let request = try #require(server.requests.first)
        #expect(server.requests.count == 1)
        #expect(request.url?.absoluteString == "\(baseAddress)/api/agents")
        #expect(request.httpMethod == "GET")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
    }

    @Test func agentsListRemainsLoadingWhileRequestIsPending() async throws {
        let server = StubServer(outcome: .pending)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        let task = Task { await home.agentsList.load() }
        await server.waitForRequestCount(1)
        #expect(home.agentsList.state == .loading)

        task.cancel()
        await task.value
    }

    @Test func agentsListFailureShowsErrorAndRetryRecovers() async throws {
        let server = StubServer(outcome: .failure(URLError(.cannotConnectToHost)))
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.agentsList.load()
        #expect(home.agentsList.state == .failed(LoadFailure(message: networkMessage)))

        server.setOutcome(.json(
            #"{"agents":[{"id":"writer","name":"文档编辑","description":"润色与结构化中文长文","model":"haiku"}]}"#
        ))
        await home.agentsList.load()

        #expect(home.agentsList.state == .loaded([
            AgentSummary(
                id: "writer",
                name: "文档编辑",
                description: "润色与结构化中文长文",
                model: "haiku"
            ),
        ]))
        #expect(server.requests.count == 2)
    }

    @Test func agentsListSurfacesServerErrorHint() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"INTERNAL","message":"Agent 列表读取失败","hint":"请稍后重试"}}"#,
            status: 500
        )
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.agentsList.load()

        #expect(home.agentsList.state == .failed(
            LoadFailure(message: "Agent 列表读取失败", hint: "请稍后重试")
        ))
    }

    @Test func agentsListEmptyResponseLoadsAsEmptyList() async throws {
        let server = StubServer(json: #"{"agents":[]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.agentsList.load()

        #expect(home.agentsList.state == .loaded([]))
    }

    @Test func agentsListAutoLoadRunsOnceAndRetriesAfterCancellation() async throws {
        let loadedServer = StubServer(json: #"{"agents":[]}"#)
        let loadedApp = makeApp(server: loadedServer)
        let loadedHome = try #require(loadedApp.home)

        await loadedHome.agentsList.loadIfNeeded()
        await loadedHome.agentsList.loadIfNeeded()
        #expect(loadedServer.requests.count == 1)

        let pendingServer = StubServer(outcome: .pending)
        let pendingApp = makeApp(server: pendingServer)
        let pendingHome = try #require(pendingApp.home)
        let first = Task { await pendingHome.agentsList.loadIfNeeded() }
        await pendingServer.waitForRequestCount(1)
        first.cancel()
        await first.value
        #expect(pendingHome.agentsList.state == .loading)

        pendingServer.setOutcome(.json(
            #"{"agents":[{"id":"writer","name":"文档编辑","description":"润色与结构化中文长文","model":"haiku"}]}"#
        ))
        await pendingHome.agentsList.loadIfNeeded()
        #expect(pendingHome.agentsList.state == .loaded([
            AgentSummary(
                id: "writer",
                name: "文档编辑",
                description: "润色与结构化中文长文",
                model: "haiku"
            ),
        ]))
        #expect(pendingServer.requests.count == 2)
    }

    @Test func agentsListRefreshKeepsCurrentListWhilePendingAndReplacesIt() async throws {
        let server = StubServer(json: #"{"agents":[{"id":"writer","name":"旧名称","description":"旧描述","model":"haiku"}]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.agentsList.load()
        let oldList: AgentsListState = .loaded([
            AgentSummary(id: "writer", name: "旧名称", description: "旧描述", model: "haiku"),
        ])
        #expect(home.agentsList.state == oldList)

        server.setOutcome(.pending)
        let refreshTask = Task { await home.agentsList.refresh() }
        await server.waitForRequestCount(2)
        #expect(home.agentsList.state == oldList)
        refreshTask.cancel()
        await refreshTask.value

        server.setOutcome(.json(#"{"agents":[{"id":"writer","name":"新名称","description":"新描述","model":"opus"}]}"#))
        await home.agentsList.refresh()
        #expect(home.agentsList.state == .loaded([
            AgentSummary(id: "writer", name: "新名称", description: "新描述", model: "opus"),
        ]))
        #expect(server.requests.count == 3)
    }

    // MARK: - Agent detail

    @Test func agentDetailLoadsAndMapsAllSections() async throws {
        let server = StubServer(json: detailBody(config: fullConfig))
        let app = makeApp(server: server)
        let home = try #require(app.home)
        let model = AgentDetailModel(connection: home.connection, agentId: "research")
        #expect(model.state == .loading)

        await model.load()

        let expectedConfig = AgentConfig(
            id: "research",
            name: "研究助理",
            description: "检索资料、对比方案并整理结论",
            model: "sonnet",
            thinking: "high",
            tools: ["web_search", "read_file"],
            prompt: "你是一名严谨的研究助理。\n先列依据再给结论。",
            promptMode: "append",
            extensions: ["/Users/demo/extensions"],
            skills: ["/Users/demo/skills"],
            kind: "conversational",
            runtime: "pi-sdk",
            inputSchema: .object([
                "type": .string("object"),
                "properties": .object([
                    "topic": .object(["type": .string("string")]),
                ]),
                "required": .array([.string("topic")]),
            ]),
            outputSchema: .object([
                "type": .string("object"),
                "properties": .object([
                    "summary": .object(["type": .string("string")]),
                ]),
            ])
        )
        #expect(model.state == .loaded(AgentDetail(
            config: expectedConfig,
            unknownFields: [:],
            warnings: []
        )))
        #expect(expectedConfig.kindLabel == "会话型")
        #expect(home.agentsList.state == .loading)

        let request = try #require(server.requests.first)
        #expect(server.requests.count == 1)
        #expect(request.url?.absoluteString == "\(baseAddress)/api/agents/research")
        #expect(request.httpMethod == "GET")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
    }

    @Test func agentDetailKindLabelsMapServerValues() {
        func config(kind: String) -> AgentConfig {
            AgentConfig(
                id: "a",
                name: "A",
                description: "",
                model: "m",
                thinking: "off",
                tools: [],
                prompt: "",
                promptMode: "append",
                extensions: [],
                skills: [],
                kind: kind,
                runtime: "http",
                inputSchema: nil,
                outputSchema: nil
            )
        }

        #expect(config(kind: "conversational").kindLabel == "会话型")
        #expect(config(kind: "tool").kindLabel == "工具型")
        #expect(config(kind: "program").kindLabel == "程序型")
        #expect(config(kind: "custom").kindLabel == "custom")
    }

    @Test func agentDetailSurfacesWarningsAndReadOnlyUnknownFieldsJSON() async throws {
        let server = StubServer(json: detailBody(
            config: minimalConfig,
            unknownFields: #"{"legacyFlag":true,"nested":{"count":2},"tags":["a","b"]}"#,
            warnings: #"["工具 web_search 未安装","Prompt 模式 append 将追加到默认提示词后"]"#
        ))
        let app = makeApp(server: server)
        let home = try #require(app.home)
        let model = AgentDetailModel(connection: home.connection, agentId: "writer")

        await model.load()

        guard case .loaded(let detail) = model.state else {
            Issue.record("Agent 详情应加载成功")
            return
        }
        #expect(detail.warnings == [
            "工具 web_search 未安装",
            "Prompt 模式 append 将追加到默认提示词后",
        ])
        #expect(detail.hasUnknownFields)
        #expect(detail.unknownFieldsJSON == """
        {
          "legacyFlag": true,
          "nested": {
            "count": 2
          },
          "tags": [
            "a",
            "b"
          ]
        }
        """)
    }

    @Test func agentDetailWithoutUnknownFieldsOmitsUnknownSection() async throws {
        let server = StubServer(json: detailBody(config: minimalConfig))
        let app = makeApp(server: server)
        let home = try #require(app.home)
        let model = AgentDetailModel(connection: home.connection, agentId: "writer")

        await model.load()

        guard case .loaded(let detail) = model.state else {
            Issue.record("Agent 详情应加载成功")
            return
        }
        #expect(detail.hasUnknownFields == false)
        #expect(detail.unknownFieldsJSON == "{}")
        #expect(detail.warnings.isEmpty)
        #expect(detail.config.kindLabel == "工具型")
        #expect(detail.config.inputSchema == nil)
        #expect(detail.config.outputSchema == nil)
    }

    @Test func agentDetailRemainsLoadingWhileRequestIsPending() async throws {
        let server = StubServer(outcome: .pending)
        let app = makeApp(server: server)
        let home = try #require(app.home)
        let model = AgentDetailModel(connection: home.connection, agentId: "research")

        let task = Task { await model.load() }
        await server.waitForRequestCount(1)
        #expect(model.state == .loading)

        task.cancel()
        await task.value
    }

    @Test func agentDetailFailureShowsErrorAndRetryRecovers() async throws {
        let server = StubServer(
            json: #"{"error":{"code":"INTERNAL","message":"无法加载 Agent 详情","hint":"请稍后重试"}}"#,
            status: 503
        )
        let app = makeApp(server: server)
        let home = try #require(app.home)
        let model = AgentDetailModel(connection: home.connection, agentId: "research")

        await model.load()
        #expect(model.state == .failed(
            LoadFailure(message: "无法加载 Agent 详情", hint: "请稍后重试")
        ))

        server.setOutcome(.json(detailBody(config: fullConfig)))
        await model.load()

        guard case .loaded(let detail) = model.state else {
            Issue.record("重试后详情应加载成功")
            return
        }
        #expect(detail.config.id == "research")
        #expect(detail.config.name == "研究助理")
        #expect(server.requests.count == 2)
        #expect(server.requests.allSatisfy {
            $0.url?.absoluteString == "\(baseAddress)/api/agents/research"
                && $0.httpMethod == "GET"
                && $0.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token"
        })
    }

    // MARK: - Agent icon

    @Test func agentSummaryAndConfigDecodeOptionalIcon() async throws {
        let server = StubServer(json: #"""
        {"agents":[
          {"id":"writer","name":"文档编辑","description":"润色长文","model":"sonnet","icon":"🦊"},
          {"id":"legacy","name":"旧助手","description":"旧配置","model":"haiku"}
        ]}
        """#)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.agentsList.load()

        #expect(home.agentsList.state == .loaded([
            AgentSummary(
                id: "writer",
                name: "文档编辑",
                description: "润色长文",
                model: "sonnet",
                icon: "🦊"
            ),
            AgentSummary(
                id: "legacy",
                name: "旧助手",
                description: "旧配置",
                model: "haiku"
            ),
        ]))

        let withIconConfig = #"""
        {
          "id": "writer",
          "name": "文档编辑",
          "description": "",
          "icon": "🦊",
          "model": "haiku",
          "thinking": "off",
          "tools": [],
          "prompt": "",
          "promptMode": "replace",
          "extensions": [],
          "skills": [],
          "kind": "tool",
          "runtime": "command"
        }
        """#
        server.setOutcome(.json(detailBody(config: withIconConfig)))
        let writerModel = AgentDetailModel(connection: home.connection, agentId: "writer")
        await writerModel.load()
        guard case .loaded(let writerDetail) = writerModel.state else {
            Issue.record("带 icon 的 Agent 详情应加载成功")
            return
        }
        #expect(writerDetail.config.icon == "🦊")

        server.setOutcome(.json(detailBody(config: minimalConfig)))
        let legacyModel = AgentDetailModel(connection: home.connection, agentId: "writer")
        await legacyModel.load()
        guard case .loaded(let legacyDetail) = legacyModel.state else {
            Issue.record("缺少 icon 的旧 Agent 详情应加载成功")
            return
        }
        #expect(legacyDetail.config.icon == nil)
    }

    @Test func crossAgentSessionDecodesOptionalAgentIconAndMissingAgentPlaceholder() async throws {
        let server = StubServer(json: #"""
        {"sessions":[
          {"id":"s-1","name":"带图标会话","createdAt":"2026-12-16T00:00:00.000Z","running":false,"agent":{"id":"research","name":"研究助理","icon":"🦊"}},
          {"id":"s-2","name":"旧会话","createdAt":"2026-12-15T00:00:00.000Z","running":true,"agent":{"id":"coder","name":"代码助手"}}
        ]}
        """#)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.sessionList.load()

        #expect(home.sessionList.state == .loaded([
            ChatSessionSummary(
                id: "s-1",
                name: "带图标会话",
                createdAt: "2026-12-16T00:00:00.000Z",
                running: false,
                agent: AgentTarget(id: "research", name: "研究助理", icon: "🦊")
            ),
            ChatSessionSummary(
                id: "s-2",
                name: "旧会话",
                createdAt: "2026-12-15T00:00:00.000Z",
                running: true,
                agent: AgentTarget(id: "coder", name: "代码助手")
            ),
        ]))

        let missingAgentServer = StubServer(json: #"""
        {"sessions":[
          {"id":"s-3","name":"缺少 agent 的会话","createdAt":"2026-12-17T00:00:00.000Z","running":false}
        ]}
        """#)
        let missingApp = makeApp(server: missingAgentServer)
        let missingHome = try #require(missingApp.home)
        let agentSessions = SessionListModel(connection: missingHome.connection, agentId: "legacy")
        await agentSessions.load()

        #expect(agentSessions.state == .loaded([
            ChatSessionSummary(
                id: "s-3",
                name: "缺少 agent 的会话",
                createdAt: "2026-12-17T00:00:00.000Z",
                running: false,
                agent: AgentTarget(id: "legacy", name: "legacy")
            ),
        ]))
    }

    @Test func fallbackIconMatchesWebVectorsAndSavedIconTakesPriority() {
        #expect(AgentIcon.fallbackPool == ["✨", "🧭", "🔍", "🧪", "🎯", "🌱", "⚡", "🧩"])
        #expect(AgentIcon.fallback(for: "legacy") == "⚡")
        #expect(AgentIcon.fallback(for: "writer") == "🔍")
        #expect(AgentIcon.fallback(for: "coder") == "🔍")
        #expect(AgentIcon.fallback(for: "research") == "🎯")
        #expect(AgentIcon.fallback(for: "") == "🌱")
        #expect(AgentIcon.fallback(for: "中文") == "🌱")
        #expect(AgentIcon.fallback(for: "legacy") == AgentIcon.fallback(for: "legacy"))

        #expect(AgentIcon.resolved(icon: "🦊", agentId: "legacy") == "🦊")
        #expect(AgentIcon.resolved(icon: " 🦊 ", agentId: "legacy") == "🦊")
        #expect(AgentIcon.resolved(icon: nil, agentId: "legacy") == "⚡")
        #expect(AgentIcon.resolved(icon: "   ", agentId: "legacy") == "⚡")

        #expect(AgentSummary(
            id: "legacy",
            name: "旧助手",
            description: "",
            model: "haiku"
        ).displayIcon == "⚡")
        #expect(AgentSummary(
            id: "legacy",
            name: "旧助手",
            description: "",
            model: "haiku",
            icon: "🦊"
        ).displayIcon == "🦊")
        #expect(AgentTarget(id: "legacy", name: "旧助手", icon: "🦊").displayIcon == "🦊")
        #expect(AgentTarget(id: "legacy", name: "旧助手").displayIcon == "⚡")
    }

    // MARK: - Navigation

    @Test func openingAgentDetailAndStartingSessionUpdateNavigation() async throws {
        let server = StubServer(json: #"{"agents":[]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)
        home.selectedTab = .agents
        home.sessionsPath = [
            .chat(agentId: "coder", agentName: "代码助手", sessionId: "old-session"),
        ]

        home.openAgentDetail(AgentSummary(
            id: "writer",
            name: "文档编辑",
            description: "润色与结构化中文长文",
            model: "haiku"
        ))
        #expect(home.agentsPath == [
            .detail(agentId: "writer", agentName: "文档编辑"),
        ])

        home.startSession(agentId: "writer", agentName: "文档编辑")

        #expect(home.selectedTab == .sessions)
        #expect(home.sessionsPath == [
            .chat(agentId: "writer", agentName: "文档编辑", sessionId: nil),
        ])
    }
}
