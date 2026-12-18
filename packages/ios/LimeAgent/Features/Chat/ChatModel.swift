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

    private let connection: ConnectionModel
    private let pageLimit: Int
    private var historyGeneration = 0
    private var earlierGeneration = 0
    private var historyTask: Task<Void, Never>?
    private var earlierTask: Task<Void, Never>?

    init(
        connection: ConnectionModel,
        agentId: String,
        sessionId: String?,
        pageLimit: Int = 50
    ) {
        self.connection = connection
        self.agentId = agentId
        self.sessionId = sessionId
        self.pageLimit = pageLimit
        self.historyState = sessionId == nil ? .loaded : .loading
    }

    func load() {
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
        historyTask?.cancel()
        historyTask = nil
        earlierTask?.cancel()
        earlierTask = nil
        historyGeneration += 1
        earlierGeneration += 1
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
