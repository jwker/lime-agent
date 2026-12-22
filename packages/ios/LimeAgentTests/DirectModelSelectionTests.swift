import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Direct model iOS selection and availability")
struct DirectModelSelectionTests {
    private let baseAddress = "http://192.168.1.20:8787"
    private let networkMessage = "无法连接服务器，请确认 lime serve 正在运行。"
    private let modelListOutput = #"provider model context max-out thinking images\nanthropic claude-sonnet-5 1M 128K yes yes\nopenai gpt-5 400K 128K yes yes\nopencode-go deepseek-v4.1-flash 1M 384K yes yes"#

    private func makeConnection(server: StubServer) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            session: server.makeSession()
        )
    }

    private func makeModel(
        stub: ChatStub,
        sessionId: String? = nil,
        agentId: String = "direct-model",
        isDirectModel: Bool = true
    ) -> ChatModel {
        ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: agentId,
            sessionId: sessionId,
            isDirectModel: isDirectModel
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

    private func turnStart(
        sessionId: String,
        userItem: String,
        model: String? = nil
    ) -> String {
        let modelPart = model.map { #","model":"\#($0)""# } ?? ""
        return #"{"type":"turn_start","runId":"r-\#(sessionId)","sessionId":"\#(sessionId)","userItem":\#(userItem)\#(modelPart)}"#
    }

    private func turnEnd(runId: String = "r-s1", status: String = "completed") -> String {
        #"{"type":"turn_end","runId":"\#(runId)","status":"\#(status)"}"#
    }

    private func history(
        items: [String],
        running: Bool = false,
        model: String? = nil,
        modelAvailable: Bool? = nil
    ) -> String {
        var fields = [
            "\"items\":[\(items.joined(separator: ","))]",
            "\"running\":\(running ? "true" : "false")",
        ]
        if let model {
            fields.append("\"model\":\"\(model)\"")
        }
        if let modelAvailable {
            fields.append("\"modelAvailable\":\(modelAvailable ? "true" : "false")")
        }
        return "{\(fields.joined(separator: ","))}"
    }

    private func urlComponents(of request: URLRequest) throws -> URLComponents {
        let url = try #require(request.url)
        return try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
    }

    // MARK: - Defaults and first send

    @Test func directNewSessionLoadsServerDefaultAndManualChoiceIsSentFirst() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.setDefaultsResponse(#"{"model":"anthropic/claude-sonnet-5"}"#)
        let model = makeModel(stub: stub)

        model.load()
        #expect(model.defaultsState == .loading)
        #expect(model.currentModel == nil)
        #expect(!model.canSendMessage)
        #expect(model.modelStatusMessage == "正在加载默认模型…")

        await waitUntil { model.defaultsState == .ready }
        #expect(model.currentModel == "anthropic/claude-sonnet-5")
        #expect(model.modelAvailable == true)
        #expect(model.canSendMessage)
        #expect(model.modelStatusMessage == nil)
        #expect(stub.defaultsRequests.count == 1)
        #expect(stub.defaultsRequests.first?.httpMethod == "GET")
        #expect(stub.defaultsRequests.first?.url?.path == "/api/agents/direct-model/chat/defaults")

        let selected = await model.selectModel("openai/gpt-5")
        #expect(selected)
        #expect(model.currentModel == "openai/gpt-5")
        #expect(model.modelAvailable == true)
        #expect(model.canSendMessage)
        #expect(stub.modelUpdateRequests.isEmpty)

        let stream = stub.enqueueStream()
        #expect(model.send("你好"))
        await waitUntil { stub.messageRequests.count == 1 }
        let request = try #require(stub.messageRequests.first)
        let body = try requestBodyJSON(request)
        #expect(body["message"] as? String == "你好")
        #expect(body["model"] as? String == "openai/gpt-5")
        #expect(body["sessionId"] == nil)

        let user = userItem(id: "u1", text: "你好")
        stream.send(sse(
            "turn_start",
            turnStart(sessionId: "s-new", userItem: user, model: "openai/gpt-5")
        ))
        await waitUntil { model.sessionId == "s-new" }
        #expect(model.currentModel == "openai/gpt-5")
        #expect(model.modelAvailable == true)
        stream.send(sse("turn_end", turnEnd(runId: "r-s-new")))
        await waitUntil { !model.isRunning }
        #expect(model.canSendMessage)
    }

    @Test func directNewSessionDefaultSelectionSendsWithoutModelOverride() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.setDefaultsResponse(#"{"model":"anthropic/claude-sonnet-5"}"#)
        let model = makeModel(stub: stub)
        model.load()
        await waitUntil { model.defaultsState == .ready }
        #expect(model.currentModel == "anthropic/claude-sonnet-5")

        let stream = stub.enqueueStream()
        #expect(model.send("默认模型消息"))
        await waitUntil { stub.messageRequests.count == 1 }
        let body = try requestBodyJSON(try #require(stub.messageRequests.first))
        #expect(body["message"] as? String == "默认模型消息")
        #expect(body["model"] == nil)
        #expect(body["sessionId"] == nil)

        stream.send(sse(
            "turn_start",
            turnStart(
                sessionId: "s-default",
                userItem: userItem(id: "u1", text: "默认模型消息"),
                model: "anthropic/claude-sonnet-5"
            )
        ))
        await waitUntil { model.sessionId == "s-default" }
        #expect(model.currentModel == "anthropic/claude-sonnet-5")
        #expect(model.modelAvailable == true)
        stream.send(sse("turn_end", turnEnd(runId: "r-s-default")))
        await waitUntil { !model.isRunning }
    }

    @Test func directNewSessionWithoutDefaultRequiresManualSelection() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.setDefaultsResponse("{}")
        let model = makeModel(stub: stub)

        model.load()
        await waitUntil { model.defaultsState == .ready }
        #expect(model.currentModel == nil)
        #expect(model.modelAvailable == nil)
        #expect(!model.canSendMessage)
        #expect(model.modelStatusMessage == "请选择模型后再发送。")
        #expect(!model.send("缺少模型"))
        #expect(stub.messageRequests.isEmpty)

        let selected = await model.selectModel("openai/gpt-5")
        #expect(selected)
        #expect(model.canSendMessage)
        #expect(model.modelStatusMessage == nil)

        let stream = stub.enqueueStream()
        #expect(model.send("手动模型消息"))
        await waitUntil { stub.messageRequests.count == 1 }
        let body = try requestBodyJSON(try #require(stub.messageRequests.first))
        #expect(body["model"] as? String == "openai/gpt-5")
        #expect(body["message"] as? String == "手动模型消息")

        stream.send(sse(
            "turn_start",
            turnStart(
                sessionId: "s-manual",
                userItem: userItem(id: "u1", text: "手动模型消息"),
                model: "openai/gpt-5"
            )
        ))
        await waitUntil { model.sessionId == "s-manual" }
        stream.send(sse("turn_end", turnEnd(runId: "r-s-manual")))
        await waitUntil { !model.isRunning }
    }

    @Test func directDefaultsLoadFailureShowsChineseErrorAndRetries() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.enqueueDefaults(.json(
            #"{"error":{"code":"MODEL_DEFAULTS_FAILED","message":"无法读取默认模型。","hint":"请检查模型配置。"}}"#,
            status: 500
        ))
        stub.setDefaultsResponse(#"{"model":"openai/gpt-5"}"#)
        let model = makeModel(stub: stub)

        model.load()
        await waitUntil { model.defaultsError != nil }
        #expect(model.defaultsState == .failed(LoadFailure(
            message: "无法读取默认模型。",
            hint: "请检查模型配置。"
        )))
        #expect(model.modelStatusMessage == "无法读取默认模型。")
        #expect(model.currentModel == nil)
        #expect(!model.canSendMessage)
        #expect(!model.send("默认模型失败时不能发送"))
        #expect(stub.messageRequests.isEmpty)

        model.retryModelDefaults()
        #expect(model.defaultsState == .loading)
        await waitUntil { model.defaultsState == .ready }
        #expect(model.currentModel == "openai/gpt-5")
        #expect(model.modelAvailable == true)
        #expect(model.canSendMessage)
        #expect(stub.defaultsRequests.count == 2)
    }

    // MARK: - Model list

    @Test func directModelListLoadsSearchesRetriesAndEmptyListDisablesSend() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.setDefaultsResponse(#"{"model":"anthropic/claude-sonnet-5"}"#)
        let model = makeModel(stub: stub)
        model.load()
        await waitUntil { model.defaultsState == .ready }

        stub.enqueueModels(.pending)
        let pendingTask = Task { await model.loadModels() }
        await waitUntil { model.modelListState == .loading }
        #expect(model.modelOptions.isEmpty)
        #expect(stub.modelListRequests.count == 1)
        pendingTask.cancel()
        await pendingTask.value
        #expect(model.modelListState == .idle)
        #expect(model.modelListError == nil)

        stub.enqueueModels(.json(#"{"ok":false,"message":"无法列出模型。"}"#))
        await model.loadModels()
        #expect(model.modelListState == .failed(LoadFailure(
            message: "无法列出模型。",
            hint: nil
        )))
        #expect(model.modelListError == LoadFailure(message: "无法列出模型。", hint: nil))
        #expect(model.modelOptions.isEmpty)

        stub.setModelsResponse(#"{"ok":true,"output":"\#(modelListOutput)"}"#)
        await model.loadModels()
        #expect(model.modelListState == .loaded)
        #expect(model.modelListError == nil)
        #expect(model.modelOptions.map(\.id) == [
            "anthropic/claude-sonnet-5",
            "openai/gpt-5",
            "opencode-go/deepseek-v4.1-flash",
        ])
        let request = try #require(stub.modelListRequests.last)
        let components = try urlComponents(of: request)
        #expect(components.path == "/api/models")
        #expect(components.queryItems == [URLQueryItem(name: "keyword", value: "")])

        model.modelSearchQuery = "  DEEPSEEK  "
        #expect(model.filteredModelOptions.map(\.id) == [
            "opencode-go/deepseek-v4.1-flash",
        ])
        model.modelSearchQuery = "openai"
        #expect(model.filteredModelOptions.map(\.id) == ["openai/gpt-5"])
        model.modelSearchQuery = ""
        #expect(model.filteredModelOptions.count == 3)

        stub.setModelsResponse(#"{"ok":true,"output":""}"#)
        await model.loadModels()
        #expect(model.modelListState == .loaded)
        #expect(model.modelOptions.isEmpty)
        #expect(model.isModelListEmpty)
        #expect(!model.canSendMessage)
        #expect(model.modelStatusMessage == "没有可用模型，请选择模型后再发送。")
        #expect(!model.send("空模型列表不能发送"))
        #expect(stub.messageRequests.isEmpty)

        stub.setModelsResponse(#"{"ok":true,"output":"\#(modelListOutput)"}"#)
        await model.loadModels()
        #expect(!model.isModelListEmpty)
        #expect(model.canSendMessage)
    }

    @Test func directModelListLoadIsInvalidatedByCancelAndReload() async throws {
        let stub = ChatStub(agentId: "direct-model")
        stub.setDefaultsResponse(#"{"model":"anthropic/claude-sonnet-5"}"#)
        stub.setModelsResponse(#"{"ok":true,"output":"\#(modelListOutput)"}"#)
        let model = makeModel(stub: stub)
        model.load()
        await waitUntil { model.defaultsState == .ready }

        stub.enqueueModels(.pending)
        let cancelledTask = Task { await model.loadModels() }
        await waitUntil { model.modelListState == .loading }
        model.cancel()
        #expect(model.modelListState == .idle)
        cancelledTask.cancel()
        await cancelledTask.value
        #expect(model.modelListState == .idle)

        await model.loadModels()
        #expect(model.modelListState == .loaded)
        #expect(!model.modelOptions.isEmpty)

        stub.enqueueModels(.pending)
        let staleTask = Task { await model.loadModels() }
        await waitUntil { model.modelListState == .loading }
        model.load()
        #expect(model.modelListState == .idle)
        #expect(model.modelOptions.isEmpty)
        staleTask.cancel()
        await staleTask.value
        await waitUntil { model.defaultsState == .ready }

        stub.setModelsResponse(#"{"ok":true,"output":"\#(modelListOutput)"}"#)
        await model.loadModels()
        #expect(model.modelListState == .loaded)
        #expect(!model.modelOptions.isEmpty)
    }

    // MARK: - Existing session persistence and recovery

    @Test func directExistingUnavailableModelShowsHistoryAndRecoversAfterReselect() async throws {
        let stub = ChatStub(agentId: "direct-model")
        let items = [
            userItem(id: "u1", text: "之前的问题"),
            assistantItem(id: "a1", text: "之前的回答"),
        ]
        stub.setHistoryResponse(history(
            items: items,
            model: "anthropic/old-model",
            modelAvailable: false
        ))
        let model = makeModel(stub: stub, sessionId: "s1")

        model.load()
        await waitUntil { model.historyState == .loaded }
        #expect(model.items.map(\.id) == ["u1", "a1"])
        #expect(model.currentModel == "anthropic/old-model")
        #expect(model.modelAvailable == false)
        #expect(!model.canSendMessage)
        #expect(model.modelStatusMessage == "当前模型不可用，请重新选择模型。")
        #expect(!model.send("不可用模型不能发送"))
        #expect(stub.messageRequests.isEmpty)

        stub.setModelUpdateResponse(.json(
            #"{"model":"openai/gpt-5","modelAvailable":true}"#
        ))
        let updated = await model.selectModel("openai/gpt-5")
        #expect(updated)
        #expect(!model.isSavingModel)
        #expect(model.currentModel == "openai/gpt-5")
        #expect(model.modelAvailable == true)
        #expect(model.modelActionError == nil)
        #expect(model.canSendMessage)
        #expect(model.modelStatusMessage == nil)
        #expect(model.items.map(\.id) == ["u1", "a1"])

        let updateRequest = try #require(stub.modelUpdateRequests.first)
        #expect(updateRequest.httpMethod == "PUT")
        #expect(updateRequest.url?.path == "/api/agents/direct-model/chat/sessions/s1/model")
        let updateBody = try requestBodyJSON(updateRequest)
        #expect(updateBody["model"] as? String == "openai/gpt-5")
        #expect(Set(updateBody.keys) == Set(["model"]))

        let stream = stub.enqueueStream()
        #expect(model.send("继续同一会话"))
        await waitUntil { stub.messageRequests.count == 1 }
        let sendBody = try requestBodyJSON(try #require(stub.messageRequests.first))
        #expect(sendBody["sessionId"] as? String == "s1")
        #expect(sendBody["model"] == nil)
        #expect(model.items.map(\.id) == ["u1", "a1"])
        stream.send(sse(
            "turn_start",
            turnStart(
                sessionId: "s1",
                userItem: userItem(id: "u2", text: "继续同一会话"),
                model: "openai/gpt-5"
            )
        ))
        stream.send(sse("turn_end", turnEnd()))
        await waitUntil { !model.isRunning }
        #expect(model.items.map(\.id) == ["u1", "a1", "u2"])

        stub.setHistoryResponse(history(
            items: items,
            model: "openai/gpt-5",
            modelAvailable: true
        ))
        let reopened = makeModel(stub: stub, sessionId: "s1")
        reopened.load()
        await waitUntil { reopened.historyState == .loaded }
        #expect(reopened.items.map(\.id) == ["u1", "a1"])
        #expect(reopened.currentModel == "openai/gpt-5")
        #expect(reopened.modelAvailable == true)
        #expect(reopened.canSendMessage)
    }

    @Test func directModelUpdateFailureShowsErrorAndPreservesExistingModelState() async throws {
        let stub = ChatStub(agentId: "direct-model")
        let items = [
            userItem(id: "u1", text: "问题"),
            assistantItem(id: "a1", text: "回答"),
        ]
        stub.setHistoryResponse(history(
            items: items,
            model: "anthropic/claude-sonnet-5",
            modelAvailable: true
        ))
        let model = makeModel(stub: stub, sessionId: "s1")
        model.load()
        await waitUntil { model.historyState == .loaded }

        stub.enqueueModelUpdate(.pending)
        let pendingTask = Task { await model.selectModel("openai/pending-model") }
        await waitUntil { model.isSavingModel }
        #expect(!model.canSendMessage)
        pendingTask.cancel()
        let pendingResult = await pendingTask.value
        #expect(!pendingResult)
        #expect(!model.isSavingModel)
        #expect(model.currentModel == "anthropic/claude-sonnet-5")
        #expect(model.modelAvailable == true)
        #expect(model.canSendMessage)

        let failures: [(code: String, message: String, hint: String, status: Int)] = [
            ("MODEL_NOT_FOUND", "模型不存在。", "请选择一个可用模型。", 400),
            ("MODEL_NOT_CONFIGURED", "模型未配置。", "请先配置模型。", 400),
            ("MODEL_CREDENTIAL_MISSING", "模型凭据缺失。", "请配置 provider 凭据。", 400),
        ]
        for (index, failure) in failures.enumerated() {
            stub.setModelUpdateResponse(.json(
                #"{"error":{"code":"\#(failure.code)","message":"\#(failure.message)","hint":"\#(failure.hint)"}}"#,
                status: failure.status
            ))
            let updated = await model.selectModel("missing/model-\(index)")
            #expect(!updated)
            #expect(model.currentModel == "anthropic/claude-sonnet-5")
            #expect(model.modelAvailable == true)
            #expect(model.canSendMessage)
            #expect(model.modelActionError == LoadFailure(
                message: failure.message,
                hint: failure.hint
            ))
            #expect(model.items.map(\.id) == ["u1", "a1"])
        }
        #expect(stub.modelUpdateRequests.count == failures.count + 1)
    }

    // MARK: - Compatibility and ordinary agents

    @Test func directResponsesTolerateMissingAndInvalidModelFields() async throws {
        let missingDefaults = try JSONDecoder().decode(
            DirectModelDefaultsResponse.self,
            from: Data(#"{"model":123}"#.utf8)
        )
        #expect(missingDefaults.model == nil)
        let invalidHistory = try JSONDecoder().decode(
            ChatHistoryResponse.self,
            from: Data(#"{"items":[],"running":false,"model":42,"modelAvailable":"yes"}"#.utf8)
        )
        #expect(invalidHistory.model == nil)
        #expect(invalidHistory.modelAvailable == nil)
        let invalidUpdate = try JSONDecoder().decode(
            DirectModelUpdateResponse.self,
            from: Data(#"{"modelAvailable":"yes"}"#.utf8)
        )
        #expect(invalidUpdate.model == nil)
        #expect(invalidUpdate.modelAvailable == nil)

        let stub = ChatStub(agentId: "direct-model")
        stub.setHistoryResponse(history(items: [
            userItem(id: "u1", text: "旧问题"),
            assistantItem(id: "a1", text: "旧回答"),
        ]))
        let model = makeModel(stub: stub, sessionId: "s1")
        model.load()
        await waitUntil { model.historyState == .loaded }
        #expect(model.items.map(\.id) == ["u1", "a1"])
        #expect(model.currentModel == nil)
        #expect(model.modelAvailable == nil)
        #expect(!model.canSendMessage)
        #expect(model.modelStatusMessage == "尚未选择模型，请选择模型后再发送。")

        stub.enqueueHistory(.json(
            #"{"items":[\#(userItem(id: "u2", text: "新问题"))],"running":false,"model":123,"modelAvailable":"yes"}"#
        ))
        model.load()
        await waitUntil { model.historyState == .loaded }
        #expect(model.items.map(\.id) == ["u2"])
        #expect(model.currentModel == nil)
        #expect(model.modelAvailable == nil)
        #expect(!model.canSendMessage)

        let malformedDefaultsStub = ChatStub(agentId: "direct-model")
        malformedDefaultsStub.setDefaultsResponse(#"{"model":123}"#)
        let newModel = makeModel(stub: malformedDefaultsStub)
        newModel.load()
        await waitUntil { newModel.defaultsState == .ready }
        #expect(newModel.currentModel == nil)
        #expect(newModel.modelAvailable == nil)
        #expect(!newModel.canSendMessage)
        #expect(newModel.modelStatusMessage == "请选择模型后再发送。")

        let updateStub = ChatStub(agentId: "direct-model")
        updateStub.setHistoryResponse(history(
            items: [userItem(id: "u1", text: "问题")],
            model: "anthropic/claude-sonnet-5",
            modelAvailable: true
        ))
        updateStub.setModelUpdateResponse(.json(#"{"modelAvailable":true}"#))
        let updateModel = makeModel(stub: updateStub, sessionId: "s1")
        updateModel.load()
        await waitUntil { updateModel.historyState == .loaded }
        let updated = await updateModel.selectModel("openai/gpt-5")
        #expect(!updated)
        #expect(updateModel.currentModel == "anthropic/claude-sonnet-5")
        #expect(updateModel.modelAvailable == true)
        #expect(updateModel.modelActionError == LoadFailure(
            message: "更新会话模型失败。",
            hint: "服务器响应缺少模型信息。"
        ))
    }

    @Test func ordinaryAgentChatDoesNotRequestDirectDefaultsOrModelFields() async throws {
        let stub = ChatStub(agentId: "coder")
        let model = makeModel(
            stub: stub,
            agentId: "coder",
            isDirectModel: false
        )
        model.load()
        #expect(model.historyState == .loaded)
        #expect(model.currentModel == nil)
        #expect(model.modelAvailable == nil)
        #expect(model.modelStatusMessage == nil)
        #expect(model.canSendMessage)
        #expect(stub.defaultsRequests.isEmpty)
        #expect(stub.modelListRequests.isEmpty)
        #expect(stub.modelUpdateRequests.isEmpty)

        let stream = stub.enqueueStream()
        #expect(model.send("普通消息"))
        await waitUntil { stub.messageRequests.count == 1 }
        let body = try requestBodyJSON(try #require(stub.messageRequests.first))
        #expect(Set(body.keys) == Set(["message"]))
        #expect(body["message"] as? String == "普通消息")
        #expect(body["model"] == nil)

        stream.send(sse(
            "turn_start",
            turnStart(
                sessionId: "s1",
                userItem: userItem(id: "u1", text: "普通消息"),
                model: "ignored/direct-model"
            )
        ))
        stream.send(sse("turn_end", turnEnd()))
        await waitUntil { !model.isRunning }
        #expect(model.currentModel == nil)
        #expect(model.modelAvailable == nil)
        #expect(model.canSendMessage)
    }
}
