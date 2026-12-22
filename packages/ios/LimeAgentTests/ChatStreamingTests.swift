import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Chat streaming")
struct ChatStreamingTests {
    private let baseAddress = "http://192.168.1.20:8787"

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

    private let userItemJSON = #"{"type":"user_message","id":"u1","text":"帮我看看 README","createdAt":"2026-12-18T10:00:00.000Z"}"#

    private func turnStart(
        runId: String = "r1",
        sessionId: String = "s1",
        userItem: String
    ) -> String {
        #"{"type":"turn_start","runId":"\#(runId)","sessionId":"\#(sessionId)","userItem":\#(userItem)}"#
    }

    private func turnEnd(runId: String = "r1", status: String = "completed") -> String {
        #"{"type":"turn_end","runId":"\#(runId)","status":"\#(status)"}"#
    }

    private func bodyJSON(_ request: URLRequest) throws -> [String: Any] {
        let data = try #require(Self.bodyData(of: request), "Missing request body")
        return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    private static func bodyData(of request: URLRequest) -> Data? {
        if let body = request.httpBody {
            return body
        }
        guard let stream = request.httpBodyStream else { return nil }
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 4096)
        while stream.hasBytesAvailable {
            let count = stream.read(&buffer, maxLength: buffer.count)
            if count <= 0 { break }
            data.append(buffer, count: count)
        }
        return data
    }

    private func urlComponents(of request: URLRequest) throws -> URLComponents {
        let url = try #require(request.url)
        return try #require(URLComponents(url: url, resolvingAgainstBaseURL: false))
    }

    private func processGroups(of model: ChatModel) -> [ProcessGroup] {
        ProcessGroupDerivation.deriveGroups(from: model.items, running: model.isRunning)
    }

    @Test func newSessionStreamsAssistantDeltasAndRecordsSessionId() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: nil
        )
        model.load()

        let stream = stub.enqueueStream()
        #expect(model.send("帮我看看 README"))
        #expect(model.isRunning)
        await stub.server.waitForRequestCount(1)

        let request = try #require(stub.messageRequests.first)
        #expect(request.httpMethod == "POST")
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        #expect(try urlComponents(of: request).path == "/api/agents/coder/chat/messages")
        let body = try bodyJSON(request)
        #expect(body["message"] as? String == "帮我看看 README")
        #expect(body["sessionId"] == nil)

        stream.send(sse("turn_start", turnStart(sessionId: "session-new", userItem: userItemJSON)))
        await waitUntil { model.sessionId == "session-new" && model.items.count == 1 }
        #expect(model.items == [
            .userMessage(ChatUserMessage(
                id: "u1",
                text: "帮我看看 README",
                createdAt: "2026-12-18T10:00:00.000Z"
            )),
        ])
        #expect(model.sessionId == "session-new")

        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"assistant_message","id":"a1","text":""}}"#
        ))
        await waitUntil { model.items.contains(where: { $0.id == "a1" }) }

        stream.send(sse(
            "item_delta",
            #"{"type":"item_delta","itemId":"a1","delta":"你好"}"#
        ))
        await waitUntil {
            model.items.last == .assistantMessage(ChatAssistantMessage(id: "a1", text: "你好", createdAt: nil))
        }

        let deltaEvent = sse(
            "item_delta",
            #"{"type":"item_delta","itemId":"a1","delta":"世界"}"#
        )
        let deltaData = Data(deltaEvent.utf8)
        let worldMarker = Data("世".utf8)
        let markerRange = try #require(deltaData.range(of: worldMarker))
        let splitIndex = markerRange.lowerBound + 1
        stream.send(deltaData[..<splitIndex])
        try? await Task.sleep(for: .milliseconds(30))
        #expect(model.items.last == .assistantMessage(ChatAssistantMessage(id: "a1", text: "你好", createdAt: nil)))
        stream.send(deltaData[splitIndex...])
        await waitUntil {
            model.items.last == .assistantMessage(ChatAssistantMessage(id: "a1", text: "你好世界", createdAt: nil))
        }

        stream.send(sse(
            "item_end",
            #"{"type":"item_end","item":{"type":"assistant_message","id":"a1","text":"你好世界！","createdAt":"2026-12-18T10:00:02.000Z"}}"#
        ))
        await waitUntil {
            model.items.last == .assistantMessage(ChatAssistantMessage(
                id: "a1",
                text: "你好世界！",
                createdAt: "2026-12-18T10:00:02.000Z"
            ))
        }

        stream.send(sse("turn_end", turnEnd()))
        await waitUntil { !model.isRunning }
        #expect(!model.isStopping)
        #expect(model.items.count == 2)
        #expect(model.sessionId == "session-new")
    }

    @Test func existingSessionStreamsThinkingToolCallAndErrorIncrementally() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: "s1"
        )

        let stream = stub.enqueueStream()
        #expect(model.send("检查文件"))
        await stub.server.waitForRequestCount(1)
        let body = try bodyJSON(try #require(stub.messageRequests.first))
        #expect(body["sessionId"] as? String == "s1")
        #expect(body["message"] as? String == "检查文件")

        stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
        await waitUntil { model.items.contains(where: { $0.id == "u1" }) }

        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"thinking","id":"t1","text":""}}"#
        ))
        await waitUntil { model.items.contains(where: { $0.id == "t1" }) }
        stream.send(sse("item_delta", #"{"type":"item_delta","itemId":"t1","delta":"先"}"#))
        await waitUntil {
            model.items.contains(.thinking(ChatThinkingItem(id: "t1", text: "先")))
        }
        stream.send(sse("item_delta", #"{"type":"item_delta","itemId":"t1","delta":"检查"}"#))
        await waitUntil {
            model.items.contains(.thinking(ChatThinkingItem(id: "t1", text: "先检查")))
        }

        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"tool_call","id":"tool1","name":"read","status":"running","input":"{\"path\":","startedAt":"2026-12-18T10:00:01.000Z"}}"#
        ))
        await waitUntil { model.items.contains(where: { $0.id == "tool1" }) }
        stream.send(sse(
            "item_delta",
            #"{"type":"item_delta","itemId":"tool1","delta":"\"README.md\"}"}"#
        ))
        await waitUntil {
            model.items.contains(.toolCall(ChatToolCall(
                id: "tool1",
                name: "read",
                status: .running,
                input: #"{"path":"README.md"}"#,
                output: nil,
                startedAt: "2026-12-18T10:00:01.000Z",
                endedAt: nil
            )))
        }

        stream.send(sse(
            "item_end",
            ##"{"type":"item_end","item":{"type":"tool_call","id":"tool1","name":"read","status":"completed","input":"{\"path\":\"README.md\"}","output":"# Lime","startedAt":"2026-12-18T10:00:01.000Z","endedAt":"2026-12-18T10:00:02.000Z"}}"##
        ))
        await waitUntil {
            model.items.contains(.toolCall(ChatToolCall(
                id: "tool1",
                name: "read",
                status: .completed,
                input: #"{"path":"README.md"}"#,
                output: "# Lime",
                startedAt: "2026-12-18T10:00:01.000Z",
                endedAt: "2026-12-18T10:00:02.000Z"
            )))
        }

        stream.send(sse(
            "error",
            #"{"type":"error","item":{"type":"error","id":"e1","message":"模型失败","code":"MODEL_ERROR"}}"#
        ))
        await waitUntil {
            model.items.contains(.error(ChatErrorItem(id: "e1", message: "模型失败", code: "MODEL_ERROR")))
        }
        #expect(model.retryableErrorIds.contains("e1"))

        stream.send(sse("turn_end", turnEnd(status: "failed")))
        await waitUntil { !model.isRunning }
        #expect(model.items.map(\.id) == ["u1", "t1", "tool1", "e1"])
        #expect(model.retryableErrorIds.contains("e1"))
    }

    @Test func streamingProcessGroupsTrackActivityFailureAndManualExpansion() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: "s1"
        )
        let stream = stub.enqueueStream()
        var expansion = ProcessGroupExpansionState()
        #expect(model.send("运行检查"))
        await stub.server.waitForRequestCount(1)

        stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
        await waitUntil { model.items.contains(where: { $0.id == "u1" }) }

        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"thinking","id":"t1","text":"分析"}}"#
        ))
        await waitUntil {
            processGroups(of: model)
                .first?.activeItemId == "t1"
        }
        let thinkingGroup = ProcessGroupDerivation.deriveGroups(
            from: model.items,
            running: model.isRunning
        )[0]
        #expect(!expansion.isExpanded(thinkingGroup))
        #expect(ProcessGroupSummary(group: thinkingGroup, expanded: false).activeText == "正在思考…")
        expansion.toggle(thinkingGroup)
        #expect(expansion.isExpanded(thinkingGroup))

        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"tool_call","id":"tc1","name":"bash","status":"running","input":"{\"command\":\"ls\"}","startedAt":"2026-12-18T10:00:01.000Z"}}"#
        ))
        await waitUntil {
            processGroups(of: model)
                .first?.activeItemId == "tc1"
        }
        let runningGroup = ProcessGroupDerivation.deriveGroups(
            from: model.items,
            running: model.isRunning
        )[0]
        #expect(runningGroup.duration == nil)
        #expect(ProcessGroupSummary(group: runningGroup, expanded: false).activeText == "bash · ls 运行中")
        #expect(expansion.isExpanded(runningGroup))

        stream.send(sse(
            "item_end",
            ##"{"type":"item_end","item":{"type":"tool_call","id":"tc1","name":"bash","status":"failed","input":"{\"command\":\"ls\"}","output":"exit 1","startedAt":"2026-12-18T10:00:01.000Z","endedAt":"2026-12-18T10:00:01.400Z"}}"##
        ))
        await waitUntil {
            processGroups(of: model)
                .first?.hasFailure == true
        }
        let failedGroup = ProcessGroupDerivation.deriveGroups(
            from: model.items,
            running: model.isRunning
        )[0]
        #expect(failedGroup.duration == "0.4s")
        #expect(ProcessGroupSummary(group: failedGroup, expanded: false).failureText == "1 项失败")
        #expect(expansion.isExpanded(failedGroup))

        expansion.toggle(failedGroup)
        #expect(!expansion.isExpanded(failedGroup))

        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"tool_call","id":"tc2","name":"read","status":"running"}}"#
        ))
        await waitUntil {
            processGroups(of: model)
                .first?.toolCount == 2
        }
        stream.send(sse(
            "item_end",
            #"{"type":"item_end","item":{"type":"tool_call","id":"tc2","name":"read","status":"failed"}}"#
        ))
        await waitUntil {
            processGroups(of: model)
                .first?.failedToolCount == 2
        }
        let failedAgain = ProcessGroupDerivation.deriveGroups(
            from: model.items,
            running: model.isRunning
        )[0]
        #expect(failedAgain.itemIds == ["t1", "tc1", "tc2"])
        #expect(!expansion.isExpanded(failedAgain))

        stream.send(sse("turn_end", turnEnd(status: "failed")))
        await waitUntil { !model.isRunning }
    }

    @Test func streamsCRLFCommentsMultiDataLinesAndFinalEventWithoutTrailingBlankLine() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: nil
        )
        let stream = stub.enqueueStream()
        #expect(model.send("帮我看看 README"))
        await stub.server.waitForRequestCount(1)

        let chunks = [
            ": keep-alive\r\n\r\n",
            "event: turn_start\r\ndata: \(turnStart(sessionId: "s-crlf", userItem: userItemJSON))\r\n\r\n",
            "event: item_start\r\ndata: {\"type\":\"item_start\",\r\ndata: \"item\":{\"type\":\"assistant_message\",\"id\":\"a1\",\"text\":\"\"}}\r\n\r\n",
            ": ignored comment\n",
            "event: item_delta\ndata: {\"type\":\"item_delta\",\ndata: \"itemId\":\"a1\",\ndata: \"delta\":\"多行\"}\n\n",
            "event: turn_end\ndata: {\"type\":\"turn_end\",\"runId\":\"r1\",\"status\":\"completed\"}",
        ]
        for (index, chunk) in chunks.enumerated() {
            stream.send(chunk)
            if index == 4 {
                await waitUntil {
                    model.items.last == .assistantMessage(ChatAssistantMessage(id: "a1", text: "多行", createdAt: nil))
                }
            }
        }
        #expect(model.sessionId == "s-crlf")
        #expect(model.isRunning)

        stream.finish()
        await waitUntil { !model.isRunning }
        #expect(model.items == [
            .userMessage(ChatUserMessage(
                id: "u1",
                text: "帮我看看 README",
                createdAt: "2026-12-18T10:00:00.000Z"
            )),
            .assistantMessage(ChatAssistantMessage(id: "a1", text: "多行", createdAt: nil)),
        ])
    }

    @Test func stopExistingSessionPostsCancelAndRefreshesSessionListOnTurnEnd() async throws {
        let stub = ChatStub()
        let connection = makeConnection(server: stub.server)
        let sessionList = SessionListModel(connection: connection)
        let model = ChatModel(
            connection: connection,
            agentId: "coder",
            sessionId: "s1",
            sessionList: sessionList
        )

        let stream = stub.enqueueStream()
        #expect(model.send("帮我看看 README"))
        await stub.server.waitForRequestCount(1)

        stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
        await waitUntil { model.items.contains(where: { $0.id == "u1" }) }

        model.stop()
        #expect(model.isStopping)
        #expect(model.isRunning)
        await waitUntil { stub.cancelRequests.count == 1 }
        let cancelRequest = try #require(stub.cancelRequests.first)
        #expect(cancelRequest.httpMethod == "POST")
        #expect(cancelRequest.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(try urlComponents(of: cancelRequest).path == "/api/agents/coder/chat/sessions/s1/cancel")

        try? await Task.sleep(for: .milliseconds(30))
        #expect(model.isStopping)
        #expect(model.isRunning)

        stream.send(sse(
            "item_start",
            #"{"type":"item_start","item":{"type":"assistant_message","id":"a1","text":""}}"#
        ))
        stream.send(sse("item_delta", #"{"type":"item_delta","itemId":"a1","delta":"部分回复"}"#))
        stream.send(sse("turn_end", turnEnd(status: "cancelled")))
        await waitUntil { !model.isRunning && !model.isStopping }

        await waitUntil { stub.sessionRequests.count == 1 }
        let sessionRequest = try #require(stub.sessionRequests.first)
        #expect(sessionRequest.httpMethod == "GET")
        #expect(sessionRequest.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(try urlComponents(of: sessionRequest).path == "/api/chat/sessions")
        await waitUntil {
            if case .loaded = sessionList.state { return true }
            return false
        }
        #expect(model.items.map(\.id) == ["u1", "a1"])
    }

    @Test func stopBeforeTurnStartSendsCancelOnceSessionIdArrives() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: nil
        )

        let stream = stub.enqueueStream()
        #expect(model.send("帮我看看 README"))
        await stub.server.waitForRequestCount(1)

        model.stop()
        #expect(model.isStopping)
        #expect(model.isRunning)
        try? await Task.sleep(for: .milliseconds(30))
        #expect(stub.cancelRequests.isEmpty)

        stream.send(sse("turn_start", turnStart(sessionId: "s-pending", userItem: userItemJSON)))
        await waitUntil { stub.cancelRequests.count == 1 }
        let cancelRequest = try #require(stub.cancelRequests.first)
        #expect(try urlComponents(of: cancelRequest).path == "/api/agents/coder/chat/sessions/s-pending/cancel")
        #expect(model.sessionId == "s-pending")
        #expect(model.isStopping)

        stream.send(sse("turn_end", turnEnd(status: "cancelled")))
        await waitUntil { !model.isRunning && !model.isStopping }
        #expect(model.sessionId == "s-pending")
    }

    @Test func cancelResponseWithCancelledFalseRestoresRunningState() async throws {
        let stub = ChatStub()
        stub.setCancelResponse(.json(#"{"cancelled":false}"#))
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: "s1"
        )

        let stream = stub.enqueueStream()
        #expect(model.send("帮我看看 README"))
        await stub.server.waitForRequestCount(1)
        stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
        await waitUntil { model.items.contains(where: { $0.id == "u1" }) }

        model.stop()
        await waitUntil { !model.isStopping }
        #expect(model.isRunning)
        #expect(model.items.allSatisfy { if case .error = $0 { return false } else { return true } })

        stream.send(sse("turn_end", turnEnd()))
        await waitUntil { !model.isRunning }
    }

    @Test func cancelFailureRestoresStopStateAndShowsNonRetryableError() async throws {
        let stub = ChatStub()
        stub.setCancelResponse(.json(
            #"{"error":{"code":"CANCEL_FAILED","message":"取消失败"}}"#,
            status: 500
        ))
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: "s1"
        )

        let stream = stub.enqueueStream()
        #expect(model.send("帮我看看 README"))
        await stub.server.waitForRequestCount(1)
        stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
        await waitUntil { model.items.contains(where: { $0.id == "u1" }) }

        model.stop()
        #expect(model.isStopping)
        await waitUntil { !model.isStopping }
        #expect(model.isRunning)
        let errorItem = try #require(model.items.compactMap { item -> ChatErrorItem? in
            if case .error(let error) = item { return error }
            return nil
        }.first)
        #expect(errorItem.message == "取消失败")
        #expect(errorItem.code == "CANCEL_FAILED")
        #expect(model.retryableErrorIds.isEmpty)

        stream.send(sse("turn_end", turnEnd()))
        await waitUntil { !model.isRunning }
    }

    @Test func sendFailureShowsRetryableErrorAndRetryClearsItAndResends() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: nil
        )
        stub.enqueueOutcome(.json(
            #"{"error":{"code":"MODEL_BUSY","message":"模型忙","hint":"稍后再试"}}"#,
            status: 500
        ))
        #expect(model.send("重试我"))
        await waitUntil { !model.isRunning && model.items.count == 1 }

        guard case .error(let errorItem) = try #require(model.items.first) else {
            Issue.record("Expected error item")
            return
        }
        let errorId = errorItem.id
        #expect(errorItem.message == "模型忙")
        #expect(errorItem.code == "MODEL_BUSY")
        #expect(model.retryableErrorIds == [errorId])

        let stream = stub.enqueueStream()
        model.retry(errorId: errorId)
        #expect(!model.items.contains(where: { $0.id == errorId }))
        #expect(model.retryableErrorIds.isEmpty)
        #expect(model.isRunning)
        await waitUntil { stub.messageRequests.count == 2 }
        let retryRequest = try #require(stub.messageRequests.last)
        let retryBody = try bodyJSON(retryRequest)
        #expect(retryBody["message"] as? String == "重试我")
        #expect(retryBody["sessionId"] == nil)

        stream.send(sse("turn_start", turnStart(sessionId: "s-retry", userItem: userItemJSON)))
        stream.send(sse("item_start", #"{"type":"item_start","item":{"type":"assistant_message","id":"a1","text":""}}"#))
        stream.send(sse("item_delta", #"{"type":"item_delta","itemId":"a1","delta":"恢复"}"#))
        await waitUntil {
            model.items == [
                .userMessage(ChatUserMessage(
                    id: "u1",
                    text: "帮我看看 README",
                    createdAt: "2026-12-18T10:00:00.000Z"
                )),
                .assistantMessage(ChatAssistantMessage(id: "a1", text: "恢复", createdAt: nil)),
            ]
        }
        stream.send(sse("turn_end", turnEnd()))
        await waitUntil { !model.isRunning }
        #expect(model.sessionId == "s-retry")
        #expect(!model.items.contains(where: { $0.id == errorId }))
    }

    @Test func streamEndingWithoutTurnEndShowsRetryableErrorAndRetryResends() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: nil
        )

        let firstStream = stub.enqueueStream()
        #expect(model.send("断流"))
        await stub.server.waitForRequestCount(1)
        firstStream.finish()
        await waitUntil { !model.isRunning && model.items.count == 1 }

        guard case .error(let errorItem) = try #require(model.items.first) else {
            Issue.record("Expected error item")
            return
        }
        #expect(errorItem.message == "事件流意外结束。")
        #expect(errorItem.code == "INVALID_RESPONSE")
        #expect(model.retryableErrorIds == [errorItem.id])

        let secondStream = stub.enqueueStream()
        model.retry(errorId: errorItem.id)
        #expect(model.items.isEmpty)
        #expect(model.isRunning)
        await waitUntil { stub.messageRequests.count == 2 }
        let retryBody = try bodyJSON(try #require(stub.messageRequests.last))
        #expect(retryBody["message"] as? String == "断流")
        #expect(retryBody["sessionId"] == nil)

        secondStream.send(sse("turn_start", turnStart(sessionId: "s-2", userItem: userItemJSON)))
        secondStream.send(sse("turn_end", turnEnd()))
        await waitUntil { !model.isRunning }
        #expect(model.items.map(\.id) == ["u1"])
        #expect(model.retryableErrorIds.isEmpty)
        #expect(model.sessionId == "s-2")
    }

    @Test func streamNetworkFailureShowsNetworkErrorAndRetryResends() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: nil
        )

        let firstStream = stub.enqueueStream()
        #expect(model.send("网络中断"))
        await stub.server.waitForRequestCount(1)
        firstStream.fail(URLError(.networkConnectionLost))
        await waitUntil { !model.isRunning && model.items.count == 1 }

        guard case .error(let errorItem) = try #require(model.items.first) else {
            Issue.record("Expected error item")
            return
        }
        #expect(errorItem.message == "无法连接服务器，请确认 lime serve 正在运行。")
        #expect(errorItem.code == "NETWORK_ERROR")
        #expect(model.retryableErrorIds == [errorItem.id])

        let secondStream = stub.enqueueStream()
        model.retry(errorId: errorItem.id)
        #expect(model.items.isEmpty)
        await waitUntil { stub.messageRequests.count == 2 }
        secondStream.send(sse("turn_start", turnStart(sessionId: "s-network", userItem: userItemJSON)))
        secondStream.send(sse("turn_end", turnEnd()))
        await waitUntil { !model.isRunning }
        #expect(model.items.map(\.id) == ["u1"])
        #expect(model.sessionId == "s-network")
    }

    @Test func streamProtocolErrorShowsErrorAndRetryResends() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: nil
        )

        let firstStream = stub.enqueueStream()
        #expect(model.send("坏流"))
        await stub.server.waitForRequestCount(1)
        firstStream.send(": comment\n\nevent: item_delta\ndata: not json\n\n")
        await waitUntil { !model.isRunning && model.items.count == 1 }

        guard case .error(let errorItem) = try #require(model.items.first) else {
            Issue.record("Expected error item")
            return
        }
        #expect(errorItem.message == "服务器响应格式错误。")
        #expect(errorItem.code == "INVALID_RESPONSE")
        #expect(model.retryableErrorIds == [errorItem.id])

        let secondStream = stub.enqueueStream()
        model.retry(errorId: errorItem.id)
        #expect(model.items.isEmpty)
        await waitUntil { stub.messageRequests.count == 2 }
        secondStream.send(sse("turn_start", turnStart(sessionId: "s-fixed", userItem: userItemJSON)))
        secondStream.send(sse("turn_end", turnEnd()))
        await waitUntil { !model.isRunning }
        #expect(model.items.map(\.id) == ["u1"])
        #expect(model.sessionId == "s-fixed")
    }

    @Test func turnEndStatusesRestoreInputAndRefreshSessionList() async throws {
        for status in ["completed", "cancelled", "failed"] {
            let stub = ChatStub()
            let connection = makeConnection(server: stub.server)
            let sessionList = SessionListModel(connection: connection)
            let model = ChatModel(
                connection: connection,
                agentId: "coder",
                sessionId: "s1",
                sessionList: sessionList
            )
            let stream = stub.enqueueStream()
            #expect(model.send("帮我看看 README"))
            await stub.server.waitForRequestCount(1)
            stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
            await waitUntil { model.items.contains(where: { $0.id == "u1" }) }
            #expect(model.isRunning)

            stream.send(sse("turn_end", turnEnd(status: status)))
            await waitUntil { !model.isRunning }
            #expect(!model.isStopping)
            await waitUntil { stub.sessionRequests.count == 1 }
            await waitUntil {
                if case .loaded = sessionList.state { return true }
                return false
            }
            #expect(stub.sessionRequests.count == 1, "status \(status)")
        }
    }

    @Test func switchingSessionCancelsActiveStreamAndIgnoresStaleEvents() async throws {
        let stub = ChatStub()
        stub.setHistoryResponse(#"{"items":[{"type":"user_message","id":"new-1","text":"新会话消息","createdAt":"2026-12-18T10:00:01.000Z"}],"running":false}"#)
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: "s1"
        )

        let stream = stub.enqueueStream()
        #expect(model.send("旧会话消息"))
        await stub.server.waitForRequestCount(1)
        stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
        await waitUntil { model.items.contains(where: { $0.id == "u1" }) }

        model.switchSession(to: "session-2")
        await stub.server.waitForCancelledCount(1)
        await waitUntil {
            model.historyState == .loaded && model.items.map(\.id) == ["new-1"]
        }
        #expect(!model.isRunning)
        #expect(model.sessionId == "session-2")
        let historyRequest = try #require(stub.historyRequests.last)
        #expect(try urlComponents(of: historyRequest).path == "/api/agents/coder/chat/sessions/session-2/messages")

        stream.send(sse("turn_start", turnStart(sessionId: "stale", userItem: userItemJSON)))
        stream.send(sse("item_delta", #"{"type":"item_delta","itemId":"new-1","delta":"stale"}"#))
        stream.send(sse("turn_end", turnEnd()))
        try? await Task.sleep(for: .milliseconds(30))
        #expect(model.sessionId == "session-2")
        #expect(model.items.map(\.id) == ["new-1"])
        #expect(!model.isRunning)
    }

    @Test func cancellingOnLeaveCancelsActiveStreamAndIgnoresLaterEvents() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: "s1"
        )

        let stream = stub.enqueueStream()
        #expect(model.send("离开页面"))
        await stub.server.waitForRequestCount(1)
        stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
        await waitUntil { model.items.contains(where: { $0.id == "u1" }) }

        model.cancel()
        await stub.server.waitForCancelledCount(1)
        #expect(!model.isRunning)
        #expect(!model.isStopping)

        stream.send(sse("item_delta", #"{"type":"item_delta","itemId":"u1","delta":"stale"}"#))
        stream.send(sse("turn_end", turnEnd()))
        try? await Task.sleep(for: .milliseconds(30))
        #expect(model.items.map(\.id) == ["u1"])
        #expect(!model.isRunning)
    }

    @Test func ignoresTurnEndFromDifferentRunId() async throws {
        let stub = ChatStub()
        let model = ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: "s1"
        )

        let stream = stub.enqueueStream()
        #expect(model.send("帮我看看 README"))
        await stub.server.waitForRequestCount(1)
        stream.send(sse("turn_start", turnStart(runId: "r1", userItem: userItemJSON)))
        await waitUntil { model.items.contains(where: { $0.id == "u1" }) }

        stream.send(sse("turn_end", turnEnd(runId: "other", status: "completed")))
        try? await Task.sleep(for: .milliseconds(30))
        #expect(model.isRunning)

        stream.send(sse("turn_end", turnEnd(runId: "r1", status: "cancelled")))
        await waitUntil { !model.isRunning }
    }
}
