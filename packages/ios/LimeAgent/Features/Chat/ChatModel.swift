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

enum DirectModelDefaultsState: Equatable, Sendable {
    case idle
    case loading
    case ready
    case failed(LoadFailure)
}

enum DirectModelListState: Equatable, Sendable {
    case idle
    case loading
    case loaded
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

    private(set) var currentModel: String?
    private(set) var modelAvailable: Bool?
    private(set) var defaultsState: DirectModelDefaultsState = .idle
    private(set) var modelListState: DirectModelListState = .idle
    private(set) var modelOptions: [ModelOption] = []
    var modelSearchQuery = ""
    private(set) var isSavingModel = false
    private(set) var modelActionError: LoadFailure?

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
    private var modelRevision = 0
    private var defaultsGeneration = 0
    private var modelListGeneration = 0
    private var modelUpdateGeneration = 0
    private var newSessionModelManual = false
    private var pendingFork: ChatDraftFork?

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
        pollClock: any ChatPollClock = SystemChatPollClock(),
        pendingFork: ChatDraftFork? = nil
    ) {
        self.connection = connection
        self.agentId = agentId
        self.sessionId = sessionId
        self.isDirectModel = isDirectModel
        self.pageLimit = pageLimit
        self.sessionList = sessionList
        self.pollInterval = pollInterval
        self.pollClock = pollClock
        self.pendingFork = pendingFork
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

    var defaultsError: LoadFailure? {
        if case .failed(let failure) = defaultsState { return failure }
        return nil
    }

    var modelListError: LoadFailure? {
        if case .failed(let failure) = modelListState { return failure }
        return nil
    }

    var isModelListEmpty: Bool {
        guard case .loaded = modelListState else { return false }
        return modelOptions.isEmpty
    }

    var filteredModelOptions: [ModelOption] {
        let keyword = modelSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !keyword.isEmpty else { return modelOptions }
        return modelOptions.filter { option in
            option.id.localizedCaseInsensitiveContains(keyword)
                || option.provider.localizedCaseInsensitiveContains(keyword)
                || option.model.localizedCaseInsensitiveContains(keyword)
        }
    }

    var canSendMessage: Bool {
        if isRunning { return false }
        guard isDirectModel else { return true }
        if isSavingModel { return false }
        if isModelListEmpty { return false }
        let hasModel = !(currentModel ?? "")
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .isEmpty
        if sessionId == nil {
            return hasModel
        }
        return hasModel && modelAvailable == true
    }

    var modelStatusMessage: String? {
        guard isDirectModel else { return nil }
        if isSavingModel {
            return "正在更新模型…"
        }
        if sessionId == nil {
            if currentModel == nil {
                switch defaultsState {
                case .loading:
                    return "正在加载默认模型…"
                case .failed(let failure):
                    return failure.message
                case .idle, .ready:
                    return "请选择模型后再发送。"
                }
            }
            if isModelListEmpty {
                return "没有可用模型，请选择模型后再发送。"
            }
            return nil
        }
        if currentModel == nil {
            return "尚未选择模型，请选择模型后再发送。"
        }
        if modelAvailable != true {
            return "当前模型不可用，请重新选择模型。"
        }
        if isModelListEmpty {
            return "没有可用模型，请选择模型后再发送。"
        }
        return nil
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

        if isDirectModel {
            resetDirectModelState()
        }

        guard let sessionId else {
            items = []
            historyState = .loaded
            if isDirectModel {
                startDefaultsLoad()
            }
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

    func fetchChatTree(showProcess: Bool) async throws -> ChatTreeResponse {
        let sessionId = try requireBranchSessionId()
        guard let client = connection.makeClient() else {
            throw LimeError.network
        }
        return try await client.fetchChatTree(
            agentId: agentId,
            sessionId: sessionId,
            showProcess: showProcess
        )
    }

    func navigateChatTree(
        entryId: String,
        summarize: Bool
    ) async throws -> NavigateChatTreeResponse {
        let sessionId = try requireBranchSessionId()
        guard let client = connection.makeClient() else {
            throw LimeError.network
        }
        return try await client.navigateChatTree(
            agentId: agentId,
            sessionId: sessionId,
            entryId: entryId,
            summarize: summarize
        )
    }

    func forkChatSession(entryId: String) async throws -> ForkChatSessionResponse {
        let sessionId = try requireBranchSessionId()
        guard let client = connection.makeClient() else {
            throw LimeError.network
        }
        return try await client.forkChatSession(
            agentId: agentId,
            sessionId: sessionId,
            entryId: entryId
        )
    }

    func cloneChatSession() async throws -> CloneChatSessionResponse {
        let sessionId = try requireBranchSessionId()
        guard let client = connection.makeClient() else {
            throw LimeError.network
        }
        return try await client.cloneChatSession(
            agentId: agentId,
            sessionId: sessionId
        )
    }

    private func requireBranchSessionId() throws -> String {
        guard let sessionId, !isDirectModel else {
            throw LimeError.server(
                status: 0,
                message: "当前会话不支持分支操作。",
                hint: nil,
                code: "CHAT_BRANCH_UNSUPPORTED"
            )
        }
        return sessionId
    }

    @discardableResult
    func send(_ text: String) -> Bool {
        guard canSendMessage else { return false }
        guard !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return false }

        abortActiveTurn()
        let generation = streamGeneration
        let requestSessionId = sessionId
        let requestModel: String?
        if isDirectModel, sessionId == nil, newSessionModelManual {
            requestModel = currentModel
        } else {
            requestModel = nil
        }
        let sendFork = requestSessionId == nil ? pendingFork : nil
        isRunning = true
        isStopping = false
        pendingCancel = false
        activeRunId = nil

        streamTask = Task { [weak self] in
            await self?.performSend(
                sessionId: requestSessionId,
                message: text,
                model: requestModel,
                generation: generation,
                parentSessionId: sendFork?.sourceSessionId,
                sessionName: sendFork?.sessionName
            )
        }
        return true
    }

    func retryModelDefaults() {
        guard isDirectModel, sessionId == nil else { return }
        startDefaultsLoad()
    }

    func loadModels() async {
        guard isDirectModel else { return }
        guard modelListState != .loading else { return }
        modelListGeneration += 1
        let generation = modelListGeneration
        modelListState = .loading
        modelOptions = []
        modelSearchQuery = ""

        guard let client = connection.makeClient() else {
            if generation == modelListGeneration {
                modelListState = .failed(LoadFailure(.network))
            }
            return
        }
        do {
            let result = try await client.listModels(keyword: "")
            guard generation == modelListGeneration else { return }
            guard !Task.isCancelled else {
                modelListState = .idle
                return
            }
            if result.ok {
                let output = result.output ?? ""
                let parsed = ModelListParser.parse(output)
                if parsed.isEmpty && !output.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    modelListState = .failed(LoadFailure(
                        message: "无法解析模型列表输出。",
                        hint: nil
                    ))
                } else {
                    modelOptions = parsed
                    modelListState = .loaded
                }
            } else {
                modelListState = .failed(LoadFailure(
                    message: result.message ?? "无法列出模型。",
                    hint: nil
                ))
            }
        } catch is CancellationError {
            if generation == modelListGeneration {
                modelListState = .idle
            }
        } catch let error as LimeError {
            guard generation == modelListGeneration else { return }
            if Task.isCancelled || error.isUnauthorized {
                modelListState = .idle
                return
            }
            modelListState = .failed(LoadFailure(error))
        } catch {
            guard generation == modelListGeneration else { return }
            modelListState = Task.isCancelled
                ? .idle
                : .failed(LoadFailure(.network))
        }
    }

    @discardableResult
    func selectModel(_ modelID: String) async -> Bool {
        guard isDirectModel else { return false }
        let trimmed = modelID.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return false }
        modelActionError = nil

        if sessionId == nil {
            guard !isRunning else { return false }
            newSessionModelManual = true
            currentModel = trimmed
            modelAvailable = true
            modelRevision += 1
            return true
        }

        guard !isSavingModel else { return false }
        guard let targetSessionId = sessionId else { return false }
        modelUpdateGeneration += 1
        let generation = modelUpdateGeneration
        isSavingModel = true
        defer {
            if generation == modelUpdateGeneration, sessionId == targetSessionId {
                isSavingModel = false
            }
        }

        do {
            guard let client = connection.makeClient() else {
                setModelActionFailure(LoadFailure(.network))
                return false
            }
            let response = try await client.updateDirectSessionModel(
                sessionId: targetSessionId,
                model: trimmed
            )
            guard
                !Task.isCancelled,
                generation == modelUpdateGeneration,
                sessionId == targetSessionId
            else { return false }
            guard let updatedModel = response.model, !updatedModel.isEmpty else {
                setModelActionFailure(LoadFailure(
                    message: "更新会话模型失败。",
                    hint: "服务器响应缺少模型信息。"
                ))
                return false
            }
            currentModel = updatedModel
            modelAvailable = response.modelAvailable == true
            modelRevision += 1
            return true
        } catch is CancellationError {
            return false
        } catch let error as LimeError {
            guard generation == modelUpdateGeneration, sessionId == targetSessionId else {
                return false
            }
            if error.isUnauthorized { return false }
            setModelActionFailure(LoadFailure(error))
            return false
        } catch {
            guard generation == modelUpdateGeneration, sessionId == targetSessionId else {
                return false
            }
            setModelActionFailure(LoadFailure(.network))
            return false
        }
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

    func stopForBranch() async {
        guard isRunning || isStopping else { return }
        stop()
        var attempts = 0
        while isRunning, attempts < 100 {
            try? await Task.sleep(for: .milliseconds(100))
            attempts += 1
        }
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
        if isDirectModel {
            defaultsGeneration += 1
            modelUpdateGeneration += 1
            modelListGeneration += 1
            if modelListState == .loading {
                modelListState = .idle
            }
            isSavingModel = false
        }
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

    private func performSend(
        sessionId: String?,
        message: String,
        model: String?,
        generation: Int,
        parentSessionId: String? = nil,
        sessionName: String? = nil
    ) async {
        guard let client = connection.makeClient() else {
            handleSendFailure(LimeError.network, message: message, generation: generation)
            return
        }
        do {
            let sawTurnEnd = try await client.streamChatMessage(
                agentId: agentId,
                sessionId: sessionId,
                message: message,
                model: model,
                parentSessionId: parentSessionId,
                sessionName: sessionName,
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
        case .turnStart(let runId, let sessionId, let userItem, let model):
            activeRunId = runId
            self.sessionId = sessionId
            pendingFork = nil
            if isDirectModel, let model, !model.isEmpty {
                currentModel = model
                modelAvailable = true
                modelRevision += 1
            }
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
                let modelRevisionAtStart = modelRevision
                let response = try await client.fetchChatHistory(
                    agentId: agentId,
                    sessionId: sessionId,
                    before: nil,
                    limit: pageLimit
                )
                guard isCurrentTracking(generation: generation, sessionId: sessionId) else {
                    return
                }
                applyMergedHistory(
                    response,
                    expectedModelRevision: modelRevisionAtStart
                )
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

    private func applyMergedHistory(
        _ response: ChatHistoryResponse,
        expectedModelRevision: Int? = nil
    ) {
        items = mergeHistoryItems(displayableItems(response.items))
        nextCursor = response.nextCursor
        if isDirectModel,
           expectedModelRevision == nil || expectedModelRevision == modelRevision {
            currentModel = response.model
            modelAvailable = response.model == nil
                ? nil
                : response.modelAvailable == true
        }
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
            let modelRevisionAtStart = modelRevision
            let response = try await client.fetchChatHistory(
                agentId: agentId,
                sessionId: sessionId,
                before: nil,
                limit: pageLimit
            )
            guard !Task.isCancelled, generation == historyGeneration else { return }
            applyMergedHistory(
                response,
                expectedModelRevision: modelRevisionAtStart
            )
            if response.running {
                beginSessionTracking(sessionId: sessionId, immediate: false)
            }
        } catch {
            guard let failure = Self.loadFailure(from: error) else { return }
            applyInitialFailure(failure, generation: generation)
        }
    }

    private func resetDirectModelState() {
        defaultsGeneration += 1
        modelUpdateGeneration += 1
        modelListGeneration += 1
        modelRevision += 1
        defaultsState = .idle
        currentModel = nil
        modelAvailable = nil
        isSavingModel = false
        modelActionError = nil
        newSessionModelManual = false
        modelListState = .idle
        modelOptions = []
        modelSearchQuery = ""
    }

    private func startDefaultsLoad() {
        guard isDirectModel, sessionId == nil else { return }
        defaultsGeneration += 1
        let generation = defaultsGeneration
        let expectedModelRevision = modelRevision
        defaultsState = .loading
        Task { [weak self] in
            await self?.performDefaultsLoad(
                generation: generation,
                expectedModelRevision: expectedModelRevision
            )
        }
    }

    private func performDefaultsLoad(
        generation: Int,
        expectedModelRevision: Int
    ) async {
        guard let client = connection.makeClient() else {
            guard !Task.isCancelled,
                  generation == defaultsGeneration,
                  sessionId == nil else { return }
            defaultsState = .failed(LoadFailure(.network))
            return
        }
        do {
            let response = try await client.fetchDirectModelDefaults()
            guard !Task.isCancelled,
                  generation == defaultsGeneration,
                  sessionId == nil else { return }
            if expectedModelRevision == modelRevision, !newSessionModelManual {
                currentModel = response.model
                modelAvailable = response.model == nil ? nil : true
            }
            defaultsState = .ready
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            guard !Task.isCancelled,
                  generation == defaultsGeneration,
                  sessionId == nil else { return }
            if error.isUnauthorized { return }
            defaultsState = .failed(LoadFailure(error))
        } catch {
            guard !Task.isCancelled,
                  generation == defaultsGeneration,
                  sessionId == nil else { return }
            defaultsState = .failed(LoadFailure(.network))
        }
    }

    private func setModelActionFailure(_ failure: LoadFailure) {
        modelActionError = failure
        LimeAccessibility.announce("更新会话模型失败：\(failure.displayText)")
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
