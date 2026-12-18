import Foundation
import Observation

enum ChatHistoryState: Equatable, Sendable {
    case loading
    case loaded
    case failed(LoadFailure)
}

enum EarlierHistoryState: Equatable, Sendable {
    case idle
    case loading
    case failed(LoadFailure)
}

@MainActor
@Observable
final class ChatModel {
    let agentId: String
    private(set) var sessionId: String?
    private(set) var historyState: ChatHistoryState
    private(set) var earlierState: EarlierHistoryState = .idle
    private(set) var items: [DisplayItem] = []
    private(set) var nextCursor: String?

    private(set) var isRunning = false
    private(set) var isStopping = false
    private(set) var retryableErrorIds: Set<String> = []

    private let connection: ConnectionModel
    private let pageLimit: Int
    private let sessionList: SessionListModel?
    private var historyGeneration = 0
    private var earlierGeneration = 0
    private var historyTask: Task<Void, Never>?
    private var earlierTask: Task<Void, Never>?

    private var streamGeneration = 0
    private var stopToken = 0
    private var activeRunId: String?
    private var pendingCancel = false
    private var streamTask: Task<Void, Never>?
    private var cancelTask: Task<Void, Never>?
    private var retryMessageByErrorId: [String: String] = [:]
    private var localErrorSeq = 0

    init(
        connection: ConnectionModel,
        agentId: String,
        sessionId: String?,
        pageLimit: Int = 50,
        sessionList: SessionListModel? = nil
    ) {
        self.connection = connection
        self.agentId = agentId
        self.sessionId = sessionId
        self.pageLimit = pageLimit
        self.sessionList = sessionList
        self.historyState = sessionId == nil ? .loaded : .loading
    }

    func load() {
        abortActiveTurn()
        clearRetryErrors()

        historyTask?.cancel()
        historyTask = nil
        historyGeneration += 1
        let generation = historyGeneration

        earlierTask?.cancel()
        earlierTask = nil
        earlierGeneration += 1
        earlierState = .idle

        nextCursor = nil

        guard let sessionId else {
            items = []
            historyState = .loaded
            return
        }

        items = []
        historyState = .loading
        historyTask = Task { [weak self] in
            await self?.performInitialLoad(sessionId: sessionId, generation: generation)
        }
    }

    func switchSession(to sessionId: String?) {
        self.sessionId = sessionId
        load()
    }

    @discardableResult
    func send(_ text: String) -> Bool {
        guard !isRunning else { return false }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }

        abortActiveTurn()
        let generation = streamGeneration
        let requestSessionId = sessionId
        isRunning = true
        isStopping = false
        pendingCancel = false
        activeRunId = nil

        streamTask = Task { [weak self] in
            await self?.performSend(
                sessionId: requestSessionId,
                message: text,
                generation: generation
            )
        }
        return true
    }

    func stop() {
        guard isRunning, !isStopping else { return }
        isStopping = true
        guard let sessionId else {
            pendingCancel = true
            return
        }
        startCancelRequest(sessionId: sessionId, generation: streamGeneration)
    }

    func retry(errorId: String) {
        guard !isRunning else { return }
        guard let message = retryMessageByErrorId[errorId] else { return }
        retryMessageByErrorId[errorId] = nil
        retryableErrorIds.remove(errorId)
        items.removeAll { $0.id == errorId }
        _ = send(message)
    }

    func loadEarlier() {
        guard let sessionId, let cursor = nextCursor, earlierState != .loading else { return }

        let expectedHistoryGeneration = historyGeneration
        earlierTask?.cancel()
        earlierGeneration += 1
        let earlierRequestGeneration = earlierGeneration
        earlierState = .loading

        earlierTask = Task { [weak self] in
            await self?.performLoadEarlier(
                sessionId: sessionId,
                cursor: cursor,
                expectedHistoryGeneration: expectedHistoryGeneration,
                earlierRequestGeneration: earlierRequestGeneration
            )
        }
    }

    func cancel() {
        abortActiveTurn()
        clearRetryErrors()

        historyTask?.cancel()
        historyTask = nil
        earlierTask?.cancel()
        earlierTask = nil
        historyGeneration += 1
        earlierGeneration += 1
    }

    private func abortActiveTurn() {
        streamTask?.cancel()
        streamTask = nil
        resetTurnState()
    }

    private func clearRetryErrors() {
        retryMessageByErrorId.removeAll()
        retryableErrorIds.removeAll()
    }

    private func performSend(sessionId: String?, message: String, generation: Int) async {
        guard let client = connection.makeClient() else {
            handleSendFailure(LimeError.network, message: message, generation: generation)
            return
        }
        do {
            let sawTurnEnd = try await client.streamChatMessage(
                agentId: agentId,
                sessionId: sessionId,
                message: message,
                onEvent: { [weak self] event in
                    guard let self else { return false }
                    return self.handle(event: event, message: message, generation: generation)
                }
            )
            guard !Task.isCancelled, generation == streamGeneration else { return }
            if !sawTurnEnd {
                handleStreamInterruption(message: message, generation: generation)
            }
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            guard !Task.isCancelled, generation == streamGeneration else { return }
            if error.isUnauthorized { return }
            handleSendFailure(error, message: message, generation: generation)
        } catch {
            guard !Task.isCancelled, generation == streamGeneration else { return }
            handleSendFailure(LimeError.network, message: message, generation: generation)
        }
    }

    private func handle(
        event: ChatEvent,
        message: String,
        generation: Int
    ) -> Bool {
        guard generation == streamGeneration, isRunning else { return false }
        switch event {
        case .turnStart(let runId, let sessionId, let userItem):
            activeRunId = runId
            self.sessionId = sessionId
            upsert(.userMessage(userItem))
            if pendingCancel {
                pendingCancel = false
                isStopping = true
                startCancelRequest(sessionId: sessionId, generation: generation)
            }
        case .itemStart(let item), .itemEnd(let item):
            upsert(item)
        case .itemDelta(let itemId, let delta):
            appendDelta(itemId: itemId, delta: delta)
        case .error(let item):
            upsert(.error(item))
            registerRetry(errorId: item.id, message: message)
        case .turnEnd(let runId, _):
            if let activeRunId, activeRunId != runId {
                return false
            }
            finishTurn()
            return true
        }
        return false
    }

    private func upsert(_ item: DisplayItem) {
        if let index = items.firstIndex(where: { $0.id == item.id }) {
            items[index] = item
        } else {
            items.append(item)
        }
    }

    private func appendDelta(itemId: String, delta: String) {
        guard let index = items.firstIndex(where: { $0.id == itemId }) else { return }
        switch items[index] {
        case .assistantMessage(let message):
            items[index] = .assistantMessage(
                ChatAssistantMessage(
                    id: message.id,
                    text: message.text + delta,
                    createdAt: message.createdAt
                )
            )
        case .thinking(let thinking):
            items[index] = .thinking(
                ChatThinkingItem(id: thinking.id, text: thinking.text + delta)
            )
        case .toolCall(let tool):
            items[index] = .toolCall(
                ChatToolCall(
                    id: tool.id,
                    name: tool.name,
                    status: tool.status,
                    input: (tool.input ?? "") + delta,
                    output: tool.output,
                    startedAt: tool.startedAt,
                    endedAt: tool.endedAt
                )
            )
        default:
            break
        }
    }

    private func registerRetry(errorId: String, message: String) {
        retryMessageByErrorId[errorId] = message
        retryableErrorIds.insert(errorId)
    }

    @discardableResult
    private func appendLocalError(message: String, code: String, retryMessage: String?) -> String {
        let id = "local-error:\(localErrorSeq)"
        localErrorSeq += 1
        items.append(.error(ChatErrorItem(id: id, message: message, code: code)))
        if let retryMessage {
            registerRetry(errorId: id, message: retryMessage)
        }
        return id
    }

    private func finishTurn() {
        resetTurnState()
        if let sessionList {
            Task {
                await sessionList.refresh()
            }
        }
    }

    private func handleSendFailure(_ error: LimeError, message: String, generation: Int) {
        guard generation == streamGeneration else { return }
        let code = Self.errorCode(for: error, fallback: "SEND_CHAT_MESSAGE_FAILED")
        let text = error.userMessage
        resetTurnState()
        appendLocalError(message: text, code: code, retryMessage: message)
    }

    private func handleStreamInterruption(message: String, generation: Int) {
        guard generation == streamGeneration else { return }
        resetTurnState()
        appendLocalError(
            message: "事件流意外结束。",
            code: "INVALID_RESPONSE",
            retryMessage: message
        )
    }

    private func resetTurnState() {
        streamGeneration += 1
        stopToken += 1
        cancelTask?.cancel()
        cancelTask = nil
        activeRunId = nil
        isRunning = false
        isStopping = false
        pendingCancel = false
    }

    private func startCancelRequest(sessionId: String, generation: Int) {
        cancelTask?.cancel()
        stopToken += 1
        let token = stopToken
        cancelTask = Task { [weak self] in
            await self?.performCancel(
                sessionId: sessionId,
                generation: generation,
                token: token
            )
        }
    }

    private func performCancel(sessionId: String, generation: Int, token: Int) async {
        guard let client = connection.makeClient() else {
            handleCancelFailure(LimeError.network, generation: generation, token: token)
            return
        }
        do {
            let cancelled = try await client.cancelTurn(agentId: agentId, sessionId: sessionId)
            guard !Task.isCancelled, generation == streamGeneration, token == stopToken else { return }
            if !cancelled {
                isStopping = false
                pendingCancel = false
            }
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            guard !Task.isCancelled, generation == streamGeneration, token == stopToken else { return }
            if error.isUnauthorized { return }
            handleCancelFailure(error, generation: generation, token: token)
        } catch {
            handleCancelFailure(LimeError.network, generation: generation, token: token)
        }
    }

    private func handleCancelFailure(_ error: LimeError, generation: Int, token: Int) {
        guard generation == streamGeneration, token == stopToken else { return }
        isStopping = false
        pendingCancel = false
        appendLocalError(
            message: error.userMessage,
            code: Self.errorCode(for: error, fallback: "CANCEL_CHAT_TURN_FAILED"),
            retryMessage: nil
        )
    }

    private static func errorCode(for error: LimeError, fallback: String) -> String {
        switch error {
        case .network:
            return "NETWORK_ERROR"
        case .invalidResponse:
            return "INVALID_RESPONSE"
        case .unauthorized(_, _, let code), .server(_, _, _, let code):
            let trimmed = code?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            return trimmed.isEmpty ? fallback : trimmed
        }
    }

    private func performInitialLoad(sessionId: String, generation: Int) async {
        do {
            guard let client = connection.makeClient() else {
                applyInitialFailure(LoadFailure(.network), generation: generation)
                return
            }
            let response = try await client.fetchChatHistory(
                agentId: agentId,
                sessionId: sessionId,
                before: nil,
                limit: pageLimit
            )
            guard !Task.isCancelled, generation == historyGeneration else { return }
            items = response.items
            nextCursor = response.nextCursor
            historyState = .loaded
        } catch {
            guard let failure = Self.loadFailure(from: error) else { return }
            applyInitialFailure(failure, generation: generation)
        }
    }

    private func applyInitialFailure(_ failure: LoadFailure, generation: Int) {
        guard !Task.isCancelled, generation == historyGeneration else { return }
        historyState = .failed(failure)
    }

    private func performLoadEarlier(
        sessionId: String,
        cursor: String,
        expectedHistoryGeneration: Int,
        earlierRequestGeneration: Int
    ) async {
        do {
            guard let client = connection.makeClient() else {
                applyEarlierFailure(
                    LoadFailure(.network),
                    expectedHistoryGeneration: expectedHistoryGeneration,
                    earlierRequestGeneration: earlierRequestGeneration
                )
                return
            }
            let response = try await client.fetchChatHistory(
                agentId: agentId,
                sessionId: sessionId,
                before: cursor,
                limit: pageLimit
            )
            guard
                !Task.isCancelled,
                expectedHistoryGeneration == historyGeneration,
                earlierRequestGeneration == earlierGeneration
            else { return }

            var seen = Set(items.map(\.id))
            var earlier: [DisplayItem] = []
            for item in response.items where seen.insert(item.id).inserted {
                earlier.append(item)
            }
            items = earlier + items
            nextCursor = response.nextCursor
            earlierState = .idle
        } catch {
            guard let failure = Self.loadFailure(from: error) else { return }
            applyEarlierFailure(
                failure,
                expectedHistoryGeneration: expectedHistoryGeneration,
                earlierRequestGeneration: earlierRequestGeneration
            )
        }
    }

    private func applyEarlierFailure(
        _ failure: LoadFailure,
        expectedHistoryGeneration: Int,
        earlierRequestGeneration: Int
    ) {
        guard
            !Task.isCancelled,
            expectedHistoryGeneration == historyGeneration,
            earlierRequestGeneration == earlierGeneration
        else { return }
        earlierState = .failed(failure)
    }

    private static func loadFailure(from error: Error) -> LoadFailure? {
        if error is CancellationError { return nil }
        if let limeError = error as? LimeError {
            if limeError.isUnauthorized { return nil }
            return LoadFailure(limeError)
        }
        return LoadFailure(.network)
    }
}
