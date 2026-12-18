import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Chat recovery and polling")
struct ChatRecoveryTests {
    private enum InterruptionKind: CaseIterable {
        case eof
        case network
        case protocolError
    }

    private let baseAddress = "http://192.168.1.20:8787"

    private func makeConnection(server: StubServer) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            addressStore: FakeAddressStore(address: baseAddress),
            session: server.makeSession()
        )
    }

    private func sse(_ type: String, _ json: String) -> String {
        "event: \(type)\ndata: \(json)\n\n"
    }

    private let userItemJSON = #"{"type":"user_message","id":"u1","text":"帮我看看 README","createdAt":"2026-12-18T10:00:00.000Z"}"#

    private func assistantItem(_ id: String, _ text: String) -> String {
        #"{"type":"assistant_message","id":"\#(id)","text":"\#(text)"}"#
    }

    private func historyBody(items: [String], running: Bool) -> String {
        #"{"items":[\#(items.joined(separator: ","))],"running":\#(running)}"#
    }

    private func turnStart(
        runId: String = "r1",
        sessionId: String = "s1",
        userItem: String
    ) -> String {
        #"{"type":"turn_start","runId":"\#(runId)","sessionId":"\#(sessionId)","userItem":\#(userItem)}"#
    }

    private func makeModel(
        stub: ChatStub,
        sessionId: String?,
        sessionList: SessionListModel? = nil,
        clock: ManualPollClock
    ) -> ChatModel {
        ChatModel(
            connection: makeConnection(server: stub.server),
            agentId: "coder",
            sessionId: sessionId,
            sessionList: sessionList,
            pollClock: clock
        )
    }

    @Test func streamInterruptionWithSessionRecoversHistoryForEOFNetworkAndProtocolErrors() async throws {
        for kind in InterruptionKind.allCases {
            let stub = ChatStub()
            let clock = ManualPollClock()
            let model = makeModel(stub: stub, sessionId: "s1", clock: clock)
            stub.enqueueHistory(
                historyBody(
                    items: [
                        userItemJSON,
                        assistantItem("a1", "最终回答"),
                        assistantItem("a2", "补充")
                    ],
                    running: false
                )
            )

            let stream = stub.enqueueStream()
            #expect(model.send("帮我看看 README"))
            await stub.server.waitForRequestCount(1)
            stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
            await waitUntil { model.items.map(\.id) == ["u1"] }
            stream.send(
                sse(
                    "item_start",
                    #"{"type":"item_start","item":{"type":"assistant_message","id":"a1","text":"部分"}}"#
                )
            )
            await waitUntil { model.items.map(\.id) == ["u1", "a1"] }

            switch kind {
            case .eof:
                stream.finish()
            case .network:
                stream.fail(URLError(.networkConnectionLost))
            case .protocolError:
                stream.send("event: item_delta\ndata: not json\n\n")
            }

            await waitUntil { !model.isRunning && stub.historyRequests.count == 1 }
            #expect(model.items.map(\.id) == ["u1", "a1", "a2"], "kind \(kind)")
            guard case .assistantMessage(let answer) = model.items[1] else {
                Issue.record("Expected assistant message, kind \(kind)")
                return
            }
            #expect(answer.text == "最终回答", "kind \(kind)")
            #expect(model.sessionId == "s1", "kind \(kind)")
            #expect(model.retryableErrorIds.isEmpty, "kind \(kind)")
            #expect(clock.recordedDurations.isEmpty, "kind \(kind)")

            let historyRequest = try #require(stub.historyRequests.first)
            let historyURL = try #require(historyRequest.url)
            let components = try #require(
                URLComponents(url: historyURL, resolvingAgainstBaseURL: false)
            )
            #expect(components.path == "/api/agents/coder/chat/sessions/s1/messages", "kind \(kind)")
            let queryItems = components.queryItems ?? []
            #expect(queryItems.contains(where: { $0.name == "limit" && $0.value == "50" }), "kind \(kind)")
            #expect(!queryItems.contains(where: { $0.name == "before" }), "kind \(kind)")
        }
    }

    @Test func networkInterruptionRecoversIntoRunningStateThenPollsUntilFinished() async throws {
        let stub = ChatStub()
        let clock = ManualPollClock()
        let connection = makeConnection(server: stub.server)
        let sessionList = SessionListModel(connection: connection)
        let model = ChatModel(
            connection: connection,
            agentId: "coder",
            sessionId: "s1",
            sessionList: sessionList,
            pollClock: clock
        )
        stub.enqueueHistory(
            historyBody(items: [userItemJSON, assistantItem("a1", "恢复中")], running: true)
        )
        stub.enqueueHistory(
            historyBody(
                items: [userItemJSON, assistantItem("a1", "最终回答"), assistantItem("a2", "补充")],
                running: false
            )
        )

        let stream = stub.enqueueStream()
        #expect(model.send("帮我看看 README"))
        await stub.server.waitForRequestCount(1)
        stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
        await waitUntil { model.items.map(\.id) == ["u1"] }
        stream.fail(URLError(.networkConnectionLost))

        await waitUntil { stub.historyRequests.count == 1 && clock.pendingCount == 1 }
        #expect(model.isRunning)
        #expect(!model.isStopping)
        #expect(model.items.map(\.id) == ["u1", "a1"])
        #expect(clock.recordedDurations == [.seconds(1)])

        clock.advance()
        await waitUntil { stub.historyRequests.count == 2 && !model.isRunning }
        #expect(model.items.map(\.id) == ["u1", "a1", "a2"])
        #expect(!model.isStopping)
        #expect(clock.recordedDurations == [.seconds(1)])
        await waitUntil { stub.sessionRequests.count == 1 }
        await waitUntil {
            if case .loaded = sessionList.state { return true }
            return false
        }
    }

    @Test func openingRunningSessionEntersRunningStateAndPollsEachSecond() async throws {
        let stub = ChatStub()
        let clock = ManualPollClock()
        let connection = makeConnection(server: stub.server)
        let sessionList = SessionListModel(connection: connection)
        let model = ChatModel(
            connection: connection,
            agentId: "coder",
            sessionId: "s1",
            sessionList: sessionList,
            pollClock: clock
        )
        stub.enqueueHistory(
            historyBody(items: [userItemJSON, assistantItem("a1", "初始")], running: true)
        )
        stub.enqueueHistory(
            historyBody(items: [userItemJSON, assistantItem("a1", "更新中")], running: true)
        )
        stub.enqueueHistory(
            historyBody(
                items: [userItemJSON, assistantItem("a1", "完成"), assistantItem("a2", "补充")],
                running: false
            )
        )

        model.load()
        await waitUntil {
            model.historyState == .loaded
                && model.items.map(\.id) == ["u1", "a1"]
                && model.isRunning
                && clock.pendingCount == 1
        }
        #expect(stub.historyRequests.count == 1)
        #expect(clock.recordedDurations == [.seconds(1)])

        clock.advance()
        await waitUntil {
            stub.historyRequests.count == 2
                && model.items.contains(where: { item in
                    if case .assistantMessage(let message) = item {
                        return message.text == "更新中"
                    }
                    return false
                })
                && clock.pendingCount == 1
        }
        #expect(model.isRunning)
        #expect(clock.recordedDurations == [.seconds(1), .seconds(1)])

        clock.advance()
        await waitUntil { stub.historyRequests.count == 3 && !model.isRunning }
        #expect(model.items.map(\.id) == ["u1", "a1", "a2"])
        #expect(!model.isStopping)
        #expect(clock.pendingCount == 0)
        await waitUntil { stub.sessionRequests.count == 1 }
        await waitUntil {
            if case .loaded = sessionList.state { return true }
            return false
        }
    }

    @Test func stoppingDuringPollingCallsCancelAndRestoresInputWhenFinished() async throws {
        let stub = ChatStub()
        let clock = ManualPollClock()
        let model = makeModel(stub: stub, sessionId: "s1", clock: clock)
        stub.enqueueHistory(
            historyBody(items: [userItemJSON, assistantItem("a1", "运行中")], running: true)
        )
        model.load()
        await waitUntil { model.isRunning && clock.pendingCount == 1 }

        stub.enqueueHistory(
            historyBody(
                items: [userItemJSON, assistantItem("a1", "已停止"), assistantItem("a2", "后续")],
                running: false
            )
        )
        model.stop()
        #expect(model.isStopping)
        await waitUntil { stub.cancelRequests.count == 1 }
        await waitUntil { stub.historyRequests.count == 2 && !model.isRunning }

        #expect(!model.isStopping)
        #expect(model.items.map(\.id) == ["u1", "a1", "a2"])
        let cancelRequest = try #require(stub.cancelRequests.first)
        #expect(cancelRequest.url?.path == "/api/agents/coder/chat/sessions/s1/cancel")
        #expect(clock.pendingCount == 0)
    }

    @Test func pollingFailureShowsRetryableErrorAndRetryResumesPolling() async throws {
        let stub = ChatStub()
        let clock = ManualPollClock()
        let connection = makeConnection(server: stub.server)
        let sessionList = SessionListModel(connection: connection)
        let model = ChatModel(
            connection: connection,
            agentId: "coder",
            sessionId: "s1",
            sessionList: sessionList,
            pollClock: clock
        )
        stub.enqueueHistory(
            historyBody(items: [userItemJSON, assistantItem("a1", "运行中")], running: true)
        )
        model.load()
        await waitUntil { model.isRunning && clock.pendingCount == 1 }

        stub.enqueueHistory(.failure(URLError(.cannotConnectToHost)))
        clock.advance()
        await waitUntil {
            if case .error = model.items.last { return true }
            return false
        }
        guard case .error(let errorItem) = try #require(model.items.last) else {
            Issue.record("Expected poll error item")
            return
        }
        #expect(errorItem.message == "无法连接服务器，请确认 lime serve 正在运行。")
        #expect(errorItem.code == "NETWORK_ERROR")
        #expect(model.retryableErrorIds.contains(errorItem.id))
        #expect(model.canRetry(errorId: errorItem.id))
        #expect(model.isRunning)
        #expect(clock.pendingCount == 0)

        stub.enqueueHistory(
            historyBody(
                items: [userItemJSON, assistantItem("a1", "重试恢复中"), assistantItem("a2", "进展")],
                running: true
            )
        )
        stub.enqueueHistory(
            historyBody(
                items: [userItemJSON, assistantItem("a1", "最终回答"), assistantItem("a2", "进展")],
                running: false
            )
        )
        model.retry(errorId: errorItem.id)
        #expect(!model.items.contains(where: { $0.id == errorItem.id }))
        await waitUntil {
            stub.historyRequests.count == 3
                && model.items.map(\.id) == ["u1", "a1", "a2"]
                && clock.pendingCount == 1
        }
        #expect(model.isRunning)

        clock.advance()
        await waitUntil { stub.historyRequests.count == 4 && !model.isRunning }
        guard case .assistantMessage(let answer) = model.items[1] else {
            Issue.record("Expected final assistant message")
            return
        }
        #expect(answer.text == "最终回答")
        #expect(!model.isStopping)
        await waitUntil { stub.sessionRequests.count == 1 }
    }

    @Test func switchingSessionCancelsPollingAndIgnoresStaleResults() async throws {
        let stub = ChatStub()
        let clock = ManualPollClock()
        let model = makeModel(stub: stub, sessionId: "s1", clock: clock)
        stub.enqueueHistory(
            historyBody(items: [userItemJSON, assistantItem("a1", "运行中")], running: true)
        )
        model.load()
        await waitUntil { model.isRunning && clock.pendingCount == 1 }

        stub.enqueueHistory(.pending)
        clock.advance()
        await waitUntil { stub.historyRequests.count == 2 }

        let newSessionItem = #"{"type":"user_message","id":"new-1","text":"新会话消息","createdAt":"2026-12-18T10:00:01.000Z"}"#
        stub.setHistoryResponse(historyBody(items: [newSessionItem], running: false))
        model.switchSession(to: "s2")

        await stub.server.waitForCancelledCount(1)
        await waitUntil {
            model.sessionId == "s2"
                && model.historyState == .loaded
                && model.items.map(\.id) == ["new-1"]
        }
        #expect(!model.isRunning)
        #expect(clock.pendingCount == 0)
        let lastHistory = try #require(stub.historyRequests.last)
        #expect(lastHistory.url?.path == "/api/agents/coder/chat/sessions/s2/messages")

        clock.advance()
        try? await Task.sleep(for: .milliseconds(30))
        #expect(model.items.map(\.id) == ["new-1"])
        #expect(stub.historyRequests.count == 3)
    }

    @Test func leavingCancelsInFlightPollingAndIgnoresLaterResults() async throws {
        let stub = ChatStub()
        let clock = ManualPollClock()
        let model = makeModel(stub: stub, sessionId: "s1", clock: clock)
        stub.enqueueHistory(
            historyBody(items: [userItemJSON, assistantItem("a1", "运行中")], running: true)
        )
        model.load()
        await waitUntil { model.isRunning && clock.pendingCount == 1 }

        stub.enqueueHistory(.pending)
        clock.advance()
        await waitUntil { stub.historyRequests.count == 2 }

        model.cancel()
        await stub.server.waitForCancelledCount(1)
        #expect(!model.isRunning)
        #expect(!model.isStopping)
        #expect(clock.pendingCount == 0)
        try? await Task.sleep(for: .milliseconds(30))
        #expect(model.items.map(\.id) == ["u1", "a1"])
        #expect(stub.historyRequests.count == 2)
    }

    @Test func interruptionWithoutSessionIdShowsErrorWithoutPolling() async throws {
        let stub = ChatStub()
        let clock = ManualPollClock()
        let model = makeModel(stub: stub, sessionId: nil, clock: clock)
        let stream = stub.enqueueStream()
        #expect(model.send("新会话"))
        await stub.server.waitForRequestCount(1)
        stream.finish()

        await waitUntil {
            if case .error = model.items.last { return true }
            return false
        }
        guard case .error(let errorItem) = try #require(model.items.last) else {
            Issue.record("Expected interruption error")
            return
        }
        #expect(errorItem.message == "事件流意外结束。")
        #expect(errorItem.code == "INVALID_RESPONSE")
        #expect(model.retryableErrorIds.contains(errorItem.id))
        #expect(model.sessionId == nil)
        #expect(!model.isRunning)
        #expect(stub.historyRequests.isEmpty)
        #expect(clock.recordedDurations.isEmpty)
        #expect(clock.pendingCount == 0)
    }

    @Test func turnEndRefreshesSessionListWithoutStartingPolling() async throws {
        let stub = ChatStub()
        let clock = ManualPollClock()
        let connection = makeConnection(server: stub.server)
        let sessionList = SessionListModel(connection: connection)
        let model = ChatModel(
            connection: connection,
            agentId: "coder",
            sessionId: "s1",
            sessionList: sessionList,
            pollClock: clock
        )
        let stream = stub.enqueueStream()
        #expect(model.send("完成"))
        await stub.server.waitForRequestCount(1)
        stream.send(sse("turn_start", turnStart(userItem: userItemJSON)))
        stream.send(sse("turn_end", #"{"type":"turn_end","runId":"r1","status":"completed"}"#))

        await waitUntil { !model.isRunning && stub.sessionRequests.count == 1 }
        await waitUntil {
            if case .loaded = sessionList.state { return true }
            return false
        }
        try? await Task.sleep(for: .milliseconds(30))
        #expect(stub.historyRequests.isEmpty)
        #expect(clock.recordedDurations.isEmpty)
        #expect(clock.pendingCount == 0)
    }
}

private final class ManualPollClock: ChatPollClock, @unchecked Sendable {
    private final class Waiter: @unchecked Sendable {
        private enum State {
            case pending
            case resumed
            case cancelled
            case finished
        }

        private let lock = NSLock()
        private var state: State = .pending
        private var continuation: CheckedContinuation<Void, Error>?

        var isPending: Bool {
            lock.lock()
            defer { lock.unlock() }
            return state == .pending
        }

        func install(_ continuation: CheckedContinuation<Void, Error>) {
            lock.lock()
            switch state {
            case .pending:
                self.continuation = continuation
                lock.unlock()
            case .resumed:
                state = .finished
                lock.unlock()
                continuation.resume()
            case .cancelled, .finished:
                state = .finished
                lock.unlock()
                continuation.resume(throwing: CancellationError())
            }
        }

        func resume() {
            lock.lock()
            guard state == .pending else {
                lock.unlock()
                return
            }
            state = .resumed
            if let continuation {
                state = .finished
                self.continuation = nil
                lock.unlock()
                continuation.resume()
            } else {
                lock.unlock()
            }
        }

        func cancel() {
            lock.lock()
            guard state == .pending else {
                lock.unlock()
                return
            }
            state = .cancelled
            let continuation = self.continuation
            self.continuation = nil
            lock.unlock()
            continuation?.resume(throwing: CancellationError())
        }
    }

    private let lock = NSLock()
    private var waiters: [Waiter] = []
    private var durations: [Duration] = []

    func sleep(for duration: Duration) async throws {
        try Task.checkCancellation()
        let waiter = Waiter()
        register(waiter, duration: duration)
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                waiter.install(continuation)
            }
        } onCancel: {
            waiter.cancel()
        }
    }

    private func register(_ waiter: Waiter, duration: Duration) {
        lock.lock()
        durations.append(duration)
        waiters.append(waiter)
        lock.unlock()
    }

    var pendingCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return waiters.filter(\.isPending).count
    }

    var recordedDurations: [Duration] {
        lock.lock()
        defer { lock.unlock() }
        return durations
    }

    func advance() {
        lock.lock()
        var waiter: Waiter?
        while !waiters.isEmpty {
            let candidate = waiters.removeFirst()
            if candidate.isPending {
                waiter = candidate
                break
            }
        }
        lock.unlock()
        waiter?.resume()
    }
}
