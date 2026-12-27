import Foundation
import Observation

enum TrashState: Equatable {
    case loading
    case loaded([ChatTrashItem])
    case failed(LoadFailure)
}

@MainActor
@Observable
final class TrashModel {
    private(set) var state: TrashState = .loading
    private(set) var actionError: LoadFailure?
    private(set) var busyItemId: String?
    private(set) var isClearing = false

    private let connection: ConnectionModel
    private let onRestored: (@MainActor () -> Void)?

    init(
        connection: ConnectionModel,
        onRestored: (@MainActor () -> Void)? = nil
    ) {
        self.connection = connection
        self.onRestored = onRestored
    }

    var items: [ChatTrashItem] {
        guard case .loaded(let items) = state else { return [] }
        return items
    }

    func clearActionError() {
        actionError = nil
    }

    func load() async {
        state = .loading
        actionError = nil
        do {
            guard let client = connection.makeClient() else {
                state = .failed(LoadFailure(.network))
                return
            }
            let items = try await client.fetchChatTrash()
            guard !Task.isCancelled else { return }
            state = .loaded(items)
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled { return }
            state = .failed(LoadFailure(error))
        } catch {
            state = .failed(LoadFailure(.network))
        }
    }

    func restore(_ item: ChatTrashItem) async {
        guard busyItemId == nil, !isClearing else { return }
        actionError = nil
        busyItemId = item.id
        defer { busyItemId = nil }
        let succeeded = await performAction(prefix: "恢复会话失败") { client in
            try await client.restoreChatSession(
                agentId: item.agent.id,
                sessionId: item.sessionId
            )
        }
        guard succeeded else { return }
        removeItem(item)
        onRestored?()
        LimeAccessibility.announce("已恢复会话：\(item.name)")
    }

    func deletePermanently(_ item: ChatTrashItem) async {
        guard busyItemId == nil, !isClearing else { return }
        actionError = nil
        busyItemId = item.id
        defer { busyItemId = nil }
        let succeeded = await performAction(prefix: "永久删除会话失败") { client in
            try await client.deleteTrashItem(
                agentId: item.agent.id,
                sessionId: item.sessionId
            )
        }
        guard succeeded else { return }
        removeItem(item)
        LimeAccessibility.announce("已永久删除会话：\(item.name)")
    }

    func clearAll() async {
        guard !isClearing, busyItemId == nil else { return }
        actionError = nil
        isClearing = true
        defer { isClearing = false }
        let succeeded = await performAction(prefix: "清空回收站失败") { client in
            try await client.clearChatTrash()
        }
        guard succeeded else { return }
        state = .loaded([])
        LimeAccessibility.announce("已清空回收站")
    }

    private func performAction(
        prefix: String,
        _ operation: @MainActor (LimeClient) async throws -> Void
    ) async -> Bool {
        guard let client = connection.makeClient() else {
            setActionFailure(LoadFailure(.network), prefix: prefix)
            return false
        }
        do {
            try await operation(client)
            guard !Task.isCancelled else { return false }
            return true
        } catch is CancellationError {
            return false
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled { return false }
            setActionFailure(LoadFailure(error), prefix: prefix)
            return false
        } catch {
            guard !Task.isCancelled else { return false }
            setActionFailure(LoadFailure(.network), prefix: prefix)
            return false
        }
    }

    private func removeItem(_ item: ChatTrashItem) {
        guard case .loaded(let items) = state else { return }
        state = .loaded(items.filter { $0.id != item.id })
    }

    private func setActionFailure(_ failure: LoadFailure, prefix: String) {
        actionError = failure
        let hint = failure.hint ?? ""
        LimeAccessibility.announce(
            hint.isEmpty
                ? "\(prefix)：\(failure.message)"
                : "\(prefix)：\(failure.message)，\(hint)"
        )
    }
}
