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

struct ChatVisibility: Equatable, Sendable {
    let showsAgentDetail: Bool
    let showsFiles: Bool
    let showsProcessItems: Bool
    let allowsAttachments: Bool
}

@MainActor
@Observable
final class ChatModel {
    let agentId: String
    let isDirectModel: Bool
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
    private let pollInterval: Duration
    private let pollClock: any ChatPollClock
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
    private var pollGeneration = 0
    private var pollTask: Task<Void, Never>?
    private var retryActionByErrorId: [String: RetryAction] = [:]
    private var trackingErrorId: String?
    private var localErrorSeq = 0

    private enum RetryAction {
        case resendMessage(String)
        case recoverSession(String)
    }

    init(
        connection: ConnectionModel,
        agentId: String,
        sessionId: String?,
        isDirectModel: Bool = false,
        pageLimit: Int = 50,
        sessionList: SessionListModel? = nil,
        pollInterval: Duration = .seconds(1),
        pollClock: any ChatPollClock = SystemChatPollClock()
    ) {
        self.connection = connection
        self.agentId = agentId
        self.sessionId = sessionId
        self.isDirectModel = isDirectModel
        self.pageLimit = pageLimit
        self.sessionList = sessionList
        self.pollInterval = pollInterval
        self.pollClock = pollClock
        self.historyState = sessionId == nil ? .loaded : .loading
    }

    var visibility: ChatVisibility {
        ChatVisibility(
            showsAgentDetail: !isDirectModel,
            showsFiles: !isDirectModel,
            showsProcessItems: !isDirectModel,
            allowsAttachments: false
        )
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

    func canRetry(errorId: String) -> Bool {
        guard let action = retryActionByErrorId[errorId] else { return false }
        return isRetryApplicable(action)
    }

    func retry(errorId: String) {
        guard let action = retryActionByErrorId[errorId],
              isRetryApplicable(action) else { return }
        switch action {
        case .resendMessage(let message):
            removeRetryError(errorId)
            _ = send(message)
        case .recoverSession(let sessionId):
            removeRetryError(errorId)
            beginSessionTracking(sessionId: sessionId, immediate: true)
        }
    }

    private func isRetryApplicable(_ action: RetryAction) -> Bool {
        switch action {
        case .resendMessage:
            return !isRunning
        case .recoverSession(let sessionId):
            return sessionId == self.sessionId
        }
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
        stopRunningPoll()
        resetTurnState()
    }

    private func clearRetryErrors() {
        retryActionByErrorId.removeAll()
        retryableErrorIds.removeAll()
        trackingErrorId = nil
    }

    private func removeRetryError(_ errorId: String) {
        retryActionByErrorId[errorId] = nil
        retryableErrorIds.remove(errorId)
        if trackingErrorId == errorId {
            trackingErrorId = nil
        }
        items.removeAll { $0.id == errorId }
    }

    private func refreshSessionList() {
        guard let sessionList else { return }
        Task {
            await sessionList.refresh()
        }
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
                await handleStreamInterruption(message: message, generation: generation)
            }
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            guard !Task.isCancelled, generation == streamGeneration else { return }
            if error.isUnauthorized { return }
            await handleStreamError(error, message: message, generation: generation)
        } catch {
            guard !Task.isCancelled, generation == streamGeneration else { return }
            await handleStreamError(LimeError.network, message: message, generation: generation)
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
            if !item.isCancellation {
                registerRetry(errorId: item.id, action: .resendMessage(message))
            }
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
        guard !isHiddenInDirectMode(item) else { return }
        if let index = items.firstIndex(where: { $0.id == item.id }) {
            items[index] = item
        } else {
            items.append(item)
        }
    }

    private func isHiddenInDirectMode(_ item: DisplayItem) -> Bool {
        guard !visibility.showsProcessItems else { return false }
        switch item {
        case .thinking, .toolCall:
            return true
        case .userMessage, .assistantMessage, .error:
            return false
        }
    }

    private func displayableItems(_ incoming: [DisplayItem]) -> [DisplayItem] {
        incoming.filter { !isHiddenInDirectMode($0) }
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

    private func registerRetry(errorId: String, action: RetryAction) {
        retryActionByErrorId[errorId] = action
        retryableErrorIds.insert(errorId)
    }

    @discardableResult
    private func appendLocalError(
        message: String,
        code: String,
        retry: RetryAction?
    ) -> String {
        let id = "local-error:\(localErrorSeq)"
        localErrorSeq += 1
        items.append(.error(ChatErrorItem(id: id, message: message, code: code)))
        if let retry {
            registerRetry(errorId: id, action: retry)
        }
        return id
    }

    private func finishTurn() {
        stopRunningPoll()
        resetTurnState()
        refreshSessionList()
    }

    private func finishRunningSession() {
        stopRunningPoll()
        resetTurnState()
        clearRetryErrors()
        refreshSessionList()
    }

    private func handleSendFailure(_ error: LimeError, message: String, generation: Int) {
        guard generation == streamGeneration else { return }
        let code = Self.errorCode(for: error, fallback: "SEND_CHAT_MESSAGE_FAILED")
        let text = error.userMessage
        resetTurnState()
        appendLocalError(
            message: text,
            code: code,
            retry: .resendMessage(message)
        )
    }

    private func handleStreamInterruption(message: String, generation: Int) async {
        guard generation == streamGeneration else { return }
        if let sessionId {
            recoverInterruptedSession(sessionId: sessionId)
            return
        }
        streamTask = nil
        resetTurnState()
        appendLocalError(
            message: "事件流意外结束。",
            code: "INVALID_RESPONSE",
            retry: .resendMessage(message)
        )
    }

    private func handleStreamError(_ error: LimeError, message: String, generation: Int) async {
        guard generation == streamGeneration, !error.isUnauthorized else { return }
        if let sessionId, Self.isRecoverableStreamError(error) {
            recoverInterruptedSession(sessionId: sessionId)
            return
        }
        handleSendFailure(error, message: message, generation: generation)
    }

    private func recoverInterruptedSession(sessionId: String) {
        streamTask = nil
        beginSessionTracking(sessionId: sessionId, immediate: true)
    }

    private static func isRecoverableStreamError(_ error: LimeError) -> Bool {
        switch error {
        case .network, .invalidResponse:
            return true
        case .unauthorized, .server:
            return false
        }
    }

    private func resetTurnState() {
        streamGeneration += 1
        stopToken += 1
        cancelTask?.cancel()
        cancelTask = nil
        streamTask = nil
        activeRunId = nil
        isRunning = false
        isStopping = false
        pendingCancel = false
    }

    private func stopRunningPoll() {
        pollGeneration += 1
        pollTask?.cancel()
        pollTask = nil
    }

    private func beginSessionTracking(sessionId: String, immediate: Bool) {
        if let trackingErrorId {
            removeRetryError(trackingErrorId)
        }
        stopRunningPoll()
        isRunning = true
        activeRunId = nil
        let generation = pollGeneration
        pollTask = Task { [weak self] in
            await self?.runSessionTracking(
                sessionId: sessionId,
                generation: generation,
                immediate: immediate
            )
        }
    }

    private func runSessionTracking(
        sessionId: String,
        generation: Int,
        immediate: Bool
    ) async {
        var shouldSleep = !immediate
        while isCurrentTracking(generation: generation, sessionId: sessionId) {
            if shouldSleep {
                do {
                    try await pollClock.sleep(for: pollInterval)
                } catch {
                    return
                }
                guard isCurrentTracking(generation: generation, sessionId: sessionId) else {
                    return
                }
            }
            shouldSleep = true

            guard let client = connection.makeClient() else {
                handleTrackingFailure(
                    LimeError.network,
                    sessionId: sessionId,
                    generation: generation
                )
                return
            }
            do {
                let response = try await client.fetchChatHistory(
                    agentId: agentId,
                    sessionId: sessionId,
                    before: nil,
                    limit: pageLimit
                )
                guard isCurrentTracking(generation: generation, sessionId: sessionId) else {
                    return
                }
                applyMergedHistory(response)
                if response.running {
                    continue
                }
                finishRunningSession()
                return
            } catch is CancellationError {
                return
            } catch let error as LimeError {
                guard isCurrentTracking(generation: generation, sessionId: sessionId) else {
                    return
                }
                if error.isUnauthorized { return }
                handleTrackingFailure(error, sessionId: sessionId, generation: generation)
                return
            } catch {
                guard isCurrentTracking(generation: generation, sessionId: sessionId) else {
                    return
                }
                handleTrackingFailure(
                    LimeError.network,
                    sessionId: sessionId,
                    generation: generation
                )
                return
            }
        }
    }

    private func isCurrentTracking(generation: Int, sessionId: String) -> Bool {
        !Task.isCancelled
            && generation == pollGeneration
            && self.sessionId == sessionId
    }

    private func handleTrackingFailure(
        _ error: LimeError,
        sessionId: String,
        generation: Int
    ) {
        guard generation == pollGeneration, self.sessionId == sessionId else { return }
        stopRunningPoll()
        isStopping = false
        pendingCancel = false
        trackingErrorId = appendLocalError(
            message: error.userMessage,
            code: Self.errorCode(for: error, fallback: "READ_CHAT_HISTORY_FAILED"),
            retry: .recoverSession(sessionId)
        )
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
            if cancelled {
                if streamTask == nil {
                    beginSessionTracking(sessionId: sessionId, immediate: true)
                }
            } else {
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
            retry: nil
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

    private func applyMergedHistory(_ response: ChatHistoryResponse) {
        items = mergeHistoryItems(displayableItems(response.items))
        nextCursor = response.nextCursor
        historyState = .loaded
    }

    private func mergeHistoryItems(_ incoming: [DisplayItem]) -> [DisplayItem] {
        let historyItems = Self.deduped(incoming)
        guard !items.isEmpty else { return historyItems }
        let historyIds = Set(historyItems.map(\.id))
        var older: [DisplayItem] = []
        var newer: [DisplayItem] = []
        if let firstMatch = items.firstIndex(where: { historyIds.contains($0.id) }),
           let lastMatch = items.lastIndex(where: { historyIds.contains($0.id) }) {
            older = Array(items[..<firstMatch])
            newer = Array(items[(lastMatch + 1)...])
        } else {
            newer = items
        }
        let retainedOlder = Self.deduped(older).filter { !historyIds.contains($0.id) }
        let retainedNewer = Self.deduped(newer).filter { !historyIds.contains($0.id) }
        return Self.deduped(retainedOlder + historyItems + retainedNewer)
    }

    private static func deduped(_ list: [DisplayItem]) -> [DisplayItem] {
        var result: [DisplayItem] = []
        var indexById: [String: Int] = [:]
        for item in list {
            if let index = indexById[item.id] {
                result[index] = item
            } else {
                indexById[item.id] = result.count
                result.append(item)
            }
        }
        return result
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
            applyMergedHistory(response)
            if response.running {
                beginSessionTracking(sessionId: sessionId, immediate: false)
            }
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
            for item in displayableItems(response.items) where seen.insert(item.id).inserted {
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
