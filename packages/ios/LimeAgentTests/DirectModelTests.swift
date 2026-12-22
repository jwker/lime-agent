import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Direct model iOS entry and chat")
struct DirectModelTests {
    private let baseAddress = "http://192.168.1.20:8787"
    private let networkMessage = "无法连接服务器，请确认 lime serve 正在运行。"
    private let directAgentJSON = #"{"id":"direct-model","name":"直连模型","description":"直接调用大模型，不加载工具、技能或系统提示词","icon":"💬","builtIn":true,"readOnly":true,"feature":"direct-model"}"#

    private func makeApp(server: StubServer) -> AppModel {
        AppModel(
            registry: makeLoggedInRegistry(address: baseAddress),
            session: server.makeSession()
        )
    }

    private func makeConnection(server: StubServer) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            session: server.makeSession()
        )
    }

    private func sse(_ type: String, _ json: String) -> String {
        "event: \(type)\ndata: \(json)\n\n"
    }

    private func userItem(id: String, text: String) -> String {
        #"{"type":"user_message","id":"\#(id)","text":"\#(text)","createdAt":"2026-12-18T10:00:00.000Z"}"#
    }

    private func assistantItem(id: String, text: String) -> String {
        #"{"type":"assistant_message","id":"\#(id)","text":"\#(text)"}"#
    }

    private func turnStart(sessionId: String, userItem: String) -> String {
        #"{"type":"turn_start","runId":"r-\#(sessionId)","sessionId":"\#(sessionId)","userItem":\#(userItem)}"#
    }

    private func turnEnd(runId: String = "r-s1", status: String = "completed") -> String {
        #"{"type":"turn_end","runId":"\#(runId)","status":"\#(status)"}"#
    }

    private func urlComponents(of request: URLRequest) throws -> URLComponents {
        let url = try #require(request.url)
        return try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
    }

    private func errorItem(from item: DisplayItem) -> ChatErrorItem? {
        if case .error(let error) = item { return error }
        return nil
    }

    private func assistantText(from item: DisplayItem) -> String? {
        if case .assistantMessage(let message) = item { return message.text }
        return nil
    }

    // MARK: - Decoding and entry points

    @Test func agentSummaryDecodesBuiltInMetadataAndDoesNotUseHardcodedID() async throws {
        let server = StubServer(json: #"""
        {"agents":[
          \#(directAgentJSON),
          {"id":"custom-direct","name":"自定义直连","description":"仅通过功能标识识别","icon":"✨","feature":"direct-model"},
          {"id":"direct-model","name":"旧版普通条目","description":"缺少内置字段的响应","model":"haiku"}
        ]}
        """#)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.agentPicker.load()
        guard case .loaded(let pickerAgents) = home.agentPicker.state else {
            Issue.record("Expected picker agents to load")
            return
        }
        #expect(pickerAgents.map(\.id) == ["direct-model", "custom-direct", "direct-model"])

        let direct = pickerAgents[0]
        #expect(direct.name == "直连模型")
        #expect(direct.description == "直接调用大模型，不加载工具、技能或系统提示词")
        #expect(direct.icon == "💬")
        #expect(direct.model == nil)
        #expect(direct.builtIn == true)
        #expect(direct.readOnly == true)
        #expect(direct.feature == "direct-model")
        #expect(direct.isBuiltIn)
        #expect(direct.isReadOnly)
        #expect(direct.isDirectModel)
        #expect(!direct.opensAgentDetail)
        #expect(direct.readOnlyStatusText == "只读")
        #expect(direct.actionHint == "开始直连对话")
        #expect(direct.displayIcon == "💬")

        let customDirect = pickerAgents[1]
        #expect(customDirect.id == "custom-direct")
        #expect(customDirect.isDirectModel)
        #expect(!customDirect.opensAgentDetail)
        #expect(customDirect.readOnlyStatusText == "只读")
        #expect(customDirect.actionHint == "开始直连对话")

        let legacy = pickerAgents[2]
        #expect(legacy.id == "direct-model")
        #expect(!legacy.isBuiltIn)
        #expect(!legacy.isReadOnly)
        #expect(!legacy.isDirectModel)
        #expect(legacy.opensAgentDetail)
        #expect(legacy.readOnlyStatusText == nil)
        #expect(legacy.actionHint == "查看 Agent 详情")
        #expect(legacy.model == "haiku")

        await home.agentsList.load()
        guard case .loaded(let listAgents) = home.agentsList.state else {
            Issue.record("Expected agents list to load")
            return
        }
        #expect(listAgents == pickerAgents)
        #expect(listAgents.first?.isDirectModel == true)
        #expect(listAgents.first?.name == "直连模型")
        #expect(listAgents.first?.description == "直接调用大模型，不加载工具、技能或系统提示词")
        #expect(listAgents.first?.icon == "💬")
    }

    @Test func agentTargetDecodesDirectFeatureAndLegacyFallback() async throws {
        let server = StubServer(json: #"""
        {"sessions":[
          {"id":"s-direct","name":"直连会话","createdAt":"2026-12-18T10:00:00.000Z","running":false,"agent":{"id":"direct-model","name":"直连模型","icon":"💬"}},
          {"id":"s-ordinary","name":"普通会话","createdAt":"2026-12-17T10:00:00.000Z","running":false,"agent":{"id":"coder","name":"代码助手","icon":"🤖"}}
        ]}
        """#)
        let app = makeApp(server: server)
        let home = try #require(app.home)

        await home.sessionList.load()
        guard case .loaded(let sessions) = home.sessionList.state else {
            Issue.record("Expected sessions to load")
            return
        }

        let directSession = sessions[0]
        #expect(directSession.agent == AgentTarget(
            id: "direct-model",
            name: "直连模型",
            icon: "💬"
        ))
        #expect(directSession.agent.isDirectModel)
        #expect(directSession.agent.name == "直连模型")
        #expect(directSession.agent.displayIcon == "💬")

        let ordinarySession = sessions[1]
        #expect(ordinarySession.agent.name == "代码助手")
        #expect(ordinarySession.agent.icon == "🤖")
        #expect(!ordinarySession.agent.isDirectModel)

        let decodedWithFeature = try JSONDecoder().decode(
            AgentTarget.self,
            from: Data(#"{"id":"custom-direct","name":"自定义直连","icon":"✨","feature":"direct-model"}"#.utf8)
        )
        #expect(decodedWithFeature.isDirectModel)
        #expect(!AgentTarget(id: "custom-direct", name: "普通条目", feature: "other").isDirectModel)
        #expect(AgentTarget(id: "custom-direct", name: "普通条目").id == "custom-direct")
        #expect(!AgentTarget(id: "custom-direct", name: "普通条目").isDirectModel)
    }

    @Test func directEntriesNavigateToDirectChatWithoutOpeningAgentDetail() async throws {
        let server = StubServer(json: #"{"agents":[]}"#)
        let app = makeApp(server: server)
        let home = try #require(app.home)
        let direct = try JSONDecoder().decode(
            AgentSummary.self,
            from: Data(directAgentJSON.utf8)
        )

        home.openAgentPicker()
        home.selectAgent(direct)
        #expect(!home.isAgentPickerPresented)
        #expect(home.selectedTab == .sessions)
        #expect(home.agentsPath.isEmpty)
        #expect(home.sessionsPath == [
            .chat(
                agentId: "direct-model",
                agentName: "直连模型",
                sessionId: nil,
                isDirectModel: true,
                agentIcon: "💬"
            ),
        ])

        home.selectedTab = .agents
        home.sessionsPath = []
        home.openAgentDetail(direct)
        #expect(home.selectedTab == .sessions)
        #expect(home.agentsPath.isEmpty)
        #expect(home.sessionsPath == [
            .chat(
                agentId: "direct-model",
                agentName: "直连模型",
                sessionId: nil,
                isDirectModel: true,
                agentIcon: "💬"
            ),
        ])

        home.sessionsPath = []
        home.startSession(direct)
        #expect(home.sessionsPath == [
            .chat(
                agentId: "direct-model",
                agentName: "直连模型",
                sessionId: nil,
                isDirectModel: true,
                agentIcon: "💬"
            ),
        ])

        home.sessionsPath = []
        home.openSession(ChatSessionSummary(
            id: "s-direct",
            name: "直连会话",
            createdAt: "2026-12-18T10:00:00.000Z",
            running: false,
            agent: AgentTarget(id: "direct-model", name: "直连模型", icon: "💬")
        ))
        #expect(home.sessionsPath == [
            .chat(
                agentId: "direct-model",
                agentName: "直连模型",
                sessionId: "s-direct",
                isDirectModel: true,
                agentIcon: "💬"
            ),
        ])
    }

    @Test func directChatGuardsBlockAgentDetailAndFilesRoutes() throws {
        let server = StubServer(json: "{}")
        let app = makeApp(server: server)
        let home = try #require(app.home)
        let directChat = SessionsRoute.chat(
            agentId: "direct-model",
            agentName: "直连模型",
            sessionId: "s1",
            isDirectModel: true,
            agentIcon: "💬"
        )
        home.selectedTab = .sessions
        home.sessionsPath = [directChat]
        home.agentsPath = [.detail(agentId: "writer", agentName: "文档编辑")]

        home.showAgentDetail(agentId: "direct-model", agentName: "直连模型")
        home.openSessionFiles(agentId: "direct-model", agentName: "直连模型")

        #expect(home.selectedTab == .sessions)
        #expect(home.sessionsPath == [directChat])
        #expect(home.agentsPath == [.detail(agentId: "writer", agentName: "文档编辑")])
    }

    @Test func ordinaryAgentKeepsDetailNavigationAndChatEntries() throws {
        let server = StubServer(json: "{}")
        let app = makeApp(server: server)
        let home = try #require(app.home)
        let ordinary = AgentSummary(
            id: "writer",
            name: "文档编辑",
            description: "润色与结构化中文长文",
            model: "haiku"
        )

        home.selectedTab = .agents
        home.openAgentDetail(ordinary)
        #expect(home.selectedTab == .agents)
        #expect(home.agentsPath == [.detail(agentId: "writer", agentName: "文档编辑")])

        home.openAgentPicker()
        home.selectAgent(ordinary)
        #expect(home.isAgentPickerPresented == false)
        #expect(home.sessionsPath.last == .chat(
            agentId: "writer",
            agentName: "文档编辑",
            sessionId: nil
        ))

        home.sessionsPath = [.chat(agentId: "writer", agentName: "文档编辑", sessionId: "s1")]
        home.showAgentDetail(agentId: "writer", agentName: "文档编辑")
        home.openSessionFiles(agentId: "writer", agentName: "文档编辑")
        #expect(home.sessionsPath == [
            .chat(agentId: "writer", agentName: "文档编辑", sessionId: "s1"),
            .detail(agentId: "writer", agentName: "文档编辑"),
            .files(agentId: "writer", agentName: "文档编辑"),
        ])
    }

    // MARK: - Direct session sidebar and rename

    @Test func scopedDirectSessionsUseFallbackAgentAndRenameRunningSession() async throws {
        let sessionsJSON = #"""
        {"sessions":[
          {"id":"s1","name":"默认名称","nameSource":"custom","createdAt":"2026-12-18T10:00:00.000Z","running":true}
        ]}
        """#
        let server = StubServer(responder: { request in
            let method = request.httpMethod ?? ""
            let path = request.url?.path ?? ""
            if method == "GET", path == "/api/agents/direct-model/chat/sessions" {
                return .json(sessionsJSON)
            }
            if method == "PATCH", path == "/api/agents/direct-model/chat/sessions/s1" {
                let body = requestBodyData(of: request)
                    .flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
                if let name = body?["name"] as? String {
                    return .json(
                        #"{"session":{"id":"s1","name":"\#(name)","nameSource":"custom","createdAt":"2026-12-18T10:00:00.000Z","running":true}}"#
                    )
                }
                return .json(
                    #"{"session":{"id":"s1","name":"默认名称","nameSource":"default","createdAt":"2026-12-18T10:00:00.000Z","running":true}}"#
                )
            }
            return .failure(URLError(.badServerResponse))
        })
        let fallback = AgentTarget(
            id: "direct-model",
            name: "直连模型",
            icon: "💬",
            builtIn: true,
            readOnly: true,
            feature: "direct-model"
        )
        let model = SessionListModel(
            connection: makeConnection(server: server),
            agentId: "direct-model",
            fallbackAgent: fallback
        )

        await model.load()
        guard case .loaded(let initial) = model.state else {
            Issue.record("Expected scoped direct sessions to load")
            return
        }
        let first = try #require(initial.first)
        #expect(first.agent == fallback)
        #expect(first.agent.name == "直连模型")
        #expect(first.agent.icon == "💬")
        #expect(first.agent.isDirectModel)
        #expect(first.running)

        let renamed = await model.renameSession(first, to: "  新   名称  ")
        #expect(renamed)
        #expect(model.renameError == nil)
        let patchRequest = try #require(server.requests.last)
        #expect(patchRequest.httpMethod == "PATCH")
        #expect(patchRequest.url?.path == "/api/agents/direct-model/chat/sessions/s1")
        let patchBody = try requestBodyJSON(patchRequest)
        #expect(patchBody["name"] as? String == "新 名称")
        guard case .loaded(let afterRename) = model.state else {
            Issue.record("Expected list after rename")
            return
        }
        let target = try #require(afterRename.first)
        #expect(target.name == "新 名称")
        #expect(target.nameSource == .custom)
        #expect(target.running)
        #expect(target.agent == fallback)

        let restored = await model.renameSession(target, to: nil)
        #expect(restored)
        let restoreRequest = try #require(server.requests.last)
        #expect(restoreRequest.httpMethod == "PATCH")
        let restoreBody = try requestBodyJSON(restoreRequest)
        #expect(restoreBody.keys.contains("name"))
        #expect(restoreBody["name"] is NSNull)
        guard case .loaded(let afterRestore) = model.state else {
            Issue.record("Expected list after restore")
            return
        }
        let restoredSession = try #require(afterRestore.first)
        #expect(restoredSession.name == "默认名称")
        #expect(restoredSession.nameSource == .default)
        #expect(restoredSession.running)
        #expect(restoredSession.agent == fallback)
    }

    @Test func directRenameReusesValidationAndFailureErrors() async throws {
        let server = StubServer(responder: { request in
            let method = request.httpMethod ?? ""
            let path = request.url?.path ?? ""
            if method == "GET", path == "/api/agents/direct-model/chat/sessions" {
                return .json(#"{"sessions":[{"id":"s1","name":"直连会话","createdAt":"2026-12-18T10:00:00.000Z","running":true}]}"#)
            }
            if method == "PATCH", path == "/api/agents/direct-model/chat/sessions/s1" {
                return .json(
                    #"{"error":{"code":"INTERNAL","message":"保存会话名称失败","hint":"请稍后重试"}}"#,
                    status: 500
                )
            }
            return .failure(URLError(.badServerResponse))
        })
        let connection = makeConnection(server: server)
        let fallback = AgentTarget(
            id: "direct-model",
            name: "直连模型",
            icon: "💬",
            feature: "direct-model"
        )
        let model = SessionListModel(
            connection: connection,
            agentId: "direct-model",
            fallbackAgent: fallback
        )
        await model.load()
        guard case .loaded(let sessions) = model.state else {
            Issue.record("Expected direct sessions")
            return
        }
        let target = try #require(sessions.first)

        let empty = await model.renameSession(target, to: "  \n\t ")
        #expect(!empty)
        #expect(model.renameError?.message == "会话名称不能为空。")
        #expect(server.requests.count == 1)

        let tooLong = await model.renameSession(target, to: String(repeating: "字", count: 81))
        #expect(!tooLong)
        #expect(model.renameError?.message == "会话名称不能超过 80 个字符。")
        #expect(server.requests.count == 1)

        let failed = await model.renameSession(target, to: "失败的新名称")
        #expect(!failed)
        #expect(model.renameError == LoadFailure(message: "保存会话名称失败", hint: "请稍后重试"))
        guard case .loaded(let afterFailure) = model.state else {
            Issue.record("Expected session list to remain loaded")
            return
        }
        #expect(afterFailure == sessions)
        #expect(afterFailure.first?.agent == fallback)
    }

    // MARK: - Direct chat behavior

    @Test func directChatVisibilityHidesAgentDetailFilesProcessAndAttachments() {
        let server = StubServer(json: "{}")
        let connection = makeConnection(server: server)

        let direct = ChatModel(
            connection: connection,
            agentId: "custom-direct",
            sessionId: nil,
            isDirectModel: true
        )
        #expect(direct.isDirectModel)
        #expect(direct.visibility == ChatVisibility(
            showsAgentDetail: false,
            showsFiles: false,
            showsProcessItems: false,
            allowsAttachments: false
        ))

        let ordinary = ChatModel(
            connection: connection,
            agentId: "coder",
            sessionId: nil
        )
        #expect(!ordinary.isDirectModel)
        #expect(ordinary.visibility == ChatVisibility(
            showsAgentDetail: true,
            showsFiles: true,
            showsProcessItems: true,
            allowsAttachments: false
        ))
    }

    @Test func directChatStreamsPlainTextHidesProcessItemsAndCarriesSessionID() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.setDefaultsResponse(#"{"model":"anthropic/claude-sonnet-5"}"#)
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "direct-model",
            sessionId: nil,
            isDirectModel: true
        )
        model.load()
        #expect(model.historyState == .loaded)
        await waitUntil { model.defaultsState == .ready && model.currentModel != nil }

        let stream = stub.enqueueStream()
        #expect(model.send("你好"))
        #expect(model.isRunning)
        #expect(!model.send("运行中的第二问"))

        await waitUntil { stub.messageRequests.count == 1 }
        let request = try #require(stub.messageRequests.first)
        #expect(request.httpMethod == "POST")
        #expect(request.url?.path == "/api/agents/direct-model/chat/messages")
        let initialBody = try requestBodyJSON(request)
        #expect(initialBody["message"] as? String == "你好")
        #expect(initialBody["sessionId"] == nil)
        #expect(initialBody["model"] == nil)
        #expect(Set(initialBody.keys) == Set(["message"]))

        let userJSON = userItem(id: "u1", text: "你好")
        stream.send(sse("turn_start", turnStart(sessionId: "s-direct", userItem: userJSON)))
        await waitUntil { model.sessionId == "s-direct" && model.items.map(\.id) == ["u1"] }

        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"assistant_message","id":"a1","text":""}}"#
        ))
        await waitUntil { model.items.map(\.id) == ["u1", "a1"] }

        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"thinking","id":"think-1","text":""}}"#
        ))
        stream.send(sse(
            "item_delta",
            #"{"type":"item_delta","itemId":"think-1","delta":"内部思考"}"#
        ))
        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"tool_call","id":"tool-1","name":"read","status":"running","input":""}}"#
        ))
        stream.send(sse(
            "item_delta",
            #"{"type":"item_delta","itemId":"tool-1","delta":"{}"}"#
        ))

        stream.send(sse(
            "item_delta",
            #"{"type":"item_delta","itemId":"a1","delta":"你"}"#
        ))
        await waitUntil { model.items.last.flatMap(assistantText) == "你" }
        stream.send(sse(
            "item_delta",
            #"{"type":"item_delta","itemId":"a1","delta":"好"}"#
        ))
        await waitUntil { model.items.last.flatMap(assistantText) == "你好" }
        #expect(model.items.map(\.id) == ["u1", "a1"])

        stream.send(sse(
            "item_end",
            #"{"type":"item_end","item":{"type":"assistant_message","id":"a1","text":"你好！","createdAt":"2026-12-18T10:00:02.000Z"}}"#
        ))
        await waitUntil { model.items.last.flatMap(assistantText) == "你好！" }
        stream.send(sse("turn_end", turnEnd(runId: "r-s-direct")))
        await waitUntil { !model.isRunning }
        #expect(!model.isStopping)
        #expect(model.items.map(\.id) == ["u1", "a1"])
        #expect(model.retryableErrorIds.isEmpty)

        let secondStream = stub.enqueueStream()
        #expect(model.send("继续"))
        await waitUntil { stub.messageRequests.count == 2 }
        let secondRequest = try #require(stub.messageRequests.last)
        let secondBody = try requestBodyJSON(secondRequest)
        #expect(secondBody["message"] as? String == "继续")
        #expect(secondBody["sessionId"] as? String == "s-direct")
        #expect(secondBody["model"] == nil)
        secondStream.send(sse(
            "turn_start",
            turnStart(sessionId: "s-direct", userItem: userItem(id: "u2", text: "继续"))
        ))
        secondStream.send(sse("turn_end", turnEnd(runId: "r-s-direct")))
        await waitUntil { !model.isRunning }
        #expect(model.sessionId == "s-direct")
    }

    @Test func directStopCancelsTurnLocksInputAndAllowsNextTurn() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.setHistoryResponse(
            #"{"items":[],"running":false,"model":"anthropic/claude-sonnet-5","modelAvailable":true}"#
        )
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "direct-model",
            sessionId: "s1",
            isDirectModel: true
        )
        model.load()
        await waitUntil { model.historyState == .loaded }

        let stream = stub.enqueueStream()
        #expect(model.send("请回答"))
        #expect(!model.send("并发消息"))
        await waitUntil { stub.messageRequests.count == 1 }
        stream.send(sse(
            "turn_start",
            turnStart(sessionId: "s1", userItem: userItem(id: "u1", text: "请回答"))
        ))
        await waitUntil { model.items.map(\.id) == ["u1"] }
        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"assistant_message","id":"a1","text":""}}"#
        ))
        stream.send(sse(
            "item_delta",
            #"{"type":"item_delta","itemId":"a1","delta":"部分"}"#
        ))
        await waitUntil { model.items.last.flatMap(assistantText) == "部分" }

        model.stop()
        #expect(model.isStopping)
        #expect(model.isRunning)
        await waitUntil { stub.cancelRequests.count == 1 }
        let cancelRequest = try #require(stub.cancelRequests.first)
        #expect(cancelRequest.httpMethod == "POST")
        #expect(cancelRequest.url?.path == "/api/agents/direct-model/chat/sessions/s1/cancel")

        stream.send(sse(
            "item_end",
            #"{"type":"item_end","item":{"type":"assistant_message","id":"a1","text":"部分回答"}}"#
        ))
        stream.send(sse(
            "error",
            #"{"type":"error","item":{"type":"error","id":"e1","message":"回合已取消。","code":"CHAT_TURN_CANCELLED"}}"#
        ))
        stream.send(sse("turn_end", turnEnd(status: "cancelled")))
        await waitUntil { !model.isRunning && !model.isStopping }

        #expect(model.items.map(\.id) == ["u1", "a1", "e1"])
        let error = try #require(errorItem(from: model.items[2]))
        #expect(error.isCancellation)
        #expect(error.displayTitle == "回合已取消")
        #expect(error.message == "回合已取消。")
        #expect(assistantText(from: model.items[1]) == "部分回答")
        #expect(!model.canRetry(errorId: "e1"))

        stub.setHistoryResponse(#"""
        {"items":[
          \#(userItem(id: "u1", text: "请回答")),
          \#(assistantItem(id: "a1", text: "部分回答")),
          {"type":"error","id":"e1","message":"回合已取消。","code":"CHAT_TURN_CANCELLED"}
        ],"running":false,"model":"anthropic/claude-sonnet-5","modelAvailable":true}
        """#)
        model.load()
        await waitUntil { model.historyState == .loaded }
        #expect(model.items.map(\.id) == ["u1", "a1", "e1"])
        #expect(model.items.allSatisfy { $0.id != "u2" })

        let nextStream = stub.enqueueStream()
        #expect(model.send("取消后的新问题"))
        await waitUntil { stub.messageRequests.count == 2 }
        let nextBody = try requestBodyJSON(try #require(stub.messageRequests.last))
        #expect(nextBody["sessionId"] as? String == "s1")
        nextStream.send(sse(
            "turn_start",
            turnStart(sessionId: "s1", userItem: userItem(id: "u2", text: "取消后的新问题"))
        ))
        nextStream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"assistant_message","id":"a2","text":""}}"#
        ))
        nextStream.send(sse(
            "item_delta",
            #"{"type":"item_delta","itemId":"a2","delta":"新回答"}"#
        ))
        await waitUntil { model.items.last.flatMap(assistantText) == "新回答" }
        nextStream.send(sse("turn_end", turnEnd()))
        await waitUntil { !model.isRunning }
        #expect(model.items.map(\.id) == ["u1", "a1", "e1", "u2", "a2"])
    }

    @Test func directFailedTurnKeepsPartialTextAndReopenShowsHistory() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.setHistoryResponse(
            #"{"items":[],"running":false,"model":"anthropic/claude-sonnet-5","modelAvailable":true}"#
        )
        let connection = makeConnection(server: stub.server)
        let model = ChatModel(
            connection: connection,
            agentId: "direct-model",
            sessionId: "s1",
            isDirectModel: true
        )
        model.load()
        await waitUntil { model.historyState == .loaded }

        let stream = stub.enqueueStream()
        #expect(model.send("会失败的问题"))
        await stub.server.waitForRequestCount(1)
        stream.send(sse(
            "turn_start",
            turnStart(sessionId: "s1", userItem: userItem(id: "u1", text: "会失败的问题"))
        ))
        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"assistant_message","id":"a1","text":""}}"#
        ))
        stream.send(sse(
            "item_delta",
            #"{"type":"item_delta","itemId":"a1","delta":"失败部分"}"#
        ))
        await waitUntil { model.items.last.flatMap(assistantText) == "失败部分" }
        stream.send(sse(
            "item_end",
            #"{"type":"item_end","item":{"type":"assistant_message","id":"a1","text":"失败部分回答"}}"#
        ))
        stream.send(sse(
            "error",
            #"{"type":"error","item":{"type":"error","id":"e1","message":"模型暂时不可用","code":"MODEL_ERROR"}}"#
        ))
        stream.send(sse("turn_end", turnEnd(status: "failed")))
        await waitUntil { !model.isRunning }

        #expect(model.items.map(\.id) == ["u1", "a1", "e1"])
        #expect(assistantText(from: model.items[1]) == "失败部分回答")
        let error = try #require(errorItem(from: model.items[2]))
        #expect(!error.isCancellation)
        #expect(error.displayTitle == "本回合运行失败")
        #expect(error.message == "模型暂时不可用")
        #expect(model.canRetry(errorId: "e1"))

        let history = """
        {"items":[
          \(userItem(id: "u1", text: "会失败的问题")),
          \(assistantItem(id: "a1", text: "失败部分回答")),
          {"type":"error","id":"e1","message":"模型暂时不可用","code":"MODEL_ERROR"},
          \(userItem(id: "u2", text: "下一问")),
          \(assistantItem(id: "a2", text: "下一答"))
        ],"running":false,"model":"anthropic/claude-sonnet-5","modelAvailable":true}
        """
        stub.setHistoryResponse(history)
        model.load()
        await waitUntil { model.historyState == .loaded }
        #expect(model.items.map(\.id) == ["u1", "a1", "e1", "u2", "a2"])

        let reopened = ChatModel(
            connection: connection,
            agentId: "direct-model",
            sessionId: "s1",
            isDirectModel: true
        )
        reopened.load()
        await waitUntil { reopened.historyState == .loaded }
        #expect(reopened.items.map(\.id) == ["u1", "a1", "e1", "u2", "a2"])
        #expect(assistantText(from: reopened.items[1]) == "失败部分回答")
        #expect(errorItem(from: reopened.items[2])?.displayTitle == "本回合运行失败")
    }

    @Test func directUnavailableModelShowsChineseErrorAndStaysInDirectChat() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.setDefaultsResponse(#"{"model":"anthropic/claude-sonnet-5"}"#)
        stub.enqueueOutcome(.json(
            #"{"error":{"code":"MODEL_NOT_FOUND","message":"未配置默认模型，无法开始直连对话。","hint":"请先配置默认模型。"}}"#,
            status: 500
        ))
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "direct-model",
            sessionId: nil,
            isDirectModel: true
        )
        model.load()
        await waitUntil { model.defaultsState == .ready && model.currentModel != nil }

        #expect(model.send("你好"))
        await waitUntil { !model.isRunning }
        #expect(model.items.count == 1)
        let error = try #require(errorItem(from: model.items[0]))
        #expect(error.message == "未配置默认模型，无法开始直连对话。")
        #expect(error.code == "MODEL_NOT_FOUND")
        #expect(error.displayTitle == "本回合运行失败")
        #expect(model.canRetry(errorId: error.id))
        #expect(model.historyState == .loaded)
        #expect(model.agentId == "direct-model")
        #expect(!model.visibility.showsAgentDetail)
        #expect(!model.visibility.showsFiles)
        #expect(stub.messageRequests.count == 1)
        #expect(stub.defaultsRequests.count == 1)
        #expect(stub.messageRequests.allSatisfy {
            $0.url?.path == "/api/agents/direct-model/chat/messages"
        })
    }

    @Test func directHistoryLoadFailureShowsChineseError() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.enqueueHistory(.failure(URLError(.cannotConnectToHost)))
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "direct-model",
            sessionId: "s1",
            isDirectModel: true
        )

        model.load()
        await waitUntil {
            if case .failed = model.historyState { return true }
            return false
        }
        #expect(model.historyState == .failed(
            LoadFailure(message: networkMessage)
        ))
        #expect(!model.isRunning)
        #expect(!model.visibility.showsAgentDetail)
    }

    @Test func directHistoryFiltersProcessItemsAndPaginatesOlderTurns() async throws {
        let newestPage = #"""
        {
          "items":[
            \#(userItem(id: "u2", text: "较新问题")),
            \#(assistantItem(id: "a2", text: "部分回答")),
            {"type":"error","id":"e2","message":"回合已取消。","code":"CHAT_TURN_CANCELLED"},
            {"type":"thinking","id":"t2","text":"隐藏思考"},
            {"type":"tool_call","id":"tc2","name":"read","status":"completed","input":"{}","output":"ok"}
          ],
          "nextCursor":"cursor-older",
          "running":false,
          "model":"anthropic/claude-sonnet-5",
          "modelAvailable":true
        }
        """#
        let olderPage = #"""
        {
          "items":[
            \#(userItem(id: "u1", text: "较早问题")),
            {"type":"thinking","id":"t1","text":"隐藏旧思考"},
            {"type":"tool_call","id":"tc1","name":"bash","status":"completed","input":"{}","output":"ok"},
            \#(assistantItem(id: "a1", text: "较早回答")),
            {"type":"error","id":"e1","message":"模型暂时不可用","code":"MODEL_ERROR"}
          ],
          "running":false,
          "model":"anthropic/claude-sonnet-5"
        }
        """#
        let server = StubServer(responder: { request in
            let components = request.url.flatMap {
                URLComponents(url: $0, resolvingAgainstBaseURL: false)
            }
            let before = components?.queryItems?.first { $0.name == "before" }?.value
            if let before {
                return before == "cursor-older"
                    ? .json(olderPage)
                    : .failure(URLError(.badServerResponse))
            }
            return .json(newestPage)
        })
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "direct-model",
            sessionId: "s1",
            isDirectModel: true
        )

        model.load()
        await waitUntil { model.historyState == .loaded }
        #expect(model.items.map(\.id) == ["u2", "a2", "e2"])
        #expect(model.items.allSatisfy {
            switch $0 {
            case .userMessage, .assistantMessage, .error:
                return true
            case .thinking, .toolCall:
                return false
            }
        })
        #expect(model.nextCursor == "cursor-older")

        model.loadEarlier()
        await waitUntil {
            model.earlierState == .idle && model.nextCursor == nil
        }
        #expect(model.items.map(\.id) == ["u1", "a1", "e1", "u2", "a2", "e2"])
        #expect(assistantText(from: model.items[1]) == "较早回答")
        #expect(model.items.allSatisfy {
            switch $0 {
            case .userMessage, .assistantMessage, .error:
                return true
            case .thinking, .toolCall:
                return false
            }
        })
        #expect(ProcessGroupDerivation.deriveGroups(from: model.items, running: false).isEmpty)
        #expect(ProcessGroupDerivation.deriveRows(from: model.items, running: false).map(\.id) == [
            "item:u1", "item:a1", "item:e1", "item:u2", "item:a2", "item:e2",
        ])

        #expect(server.requests.count == 2)
        let firstComponents = try urlComponents(of: server.requests[0])
        #expect(firstComponents.path == "/api/agents/direct-model/chat/sessions/s1/messages")
        #expect(firstComponents.queryItems == [URLQueryItem(name: "limit", value: "50")])
        let secondComponents = try urlComponents(of: server.requests[1])
        #expect(secondComponents.path == "/api/agents/direct-model/chat/sessions/s1/messages")
        #expect(secondComponents.queryItems == [
            URLQueryItem(name: "limit", value: "50"),
            URLQueryItem(name: "before", value: "cursor-older"),
        ])
    }
}
