import Foundation
import Observation

enum AgentDetailState: Equatable {
    case loading
    case loaded(AgentDetail)
    case failed(LoadFailure)
}

@MainActor
@Observable
final class AgentDetailModel {
    let agentId: String
    private(set) var state: AgentDetailState = .loading

    private(set) var isSyncing = false
    private(set) var syncSuccessMessage: String?
    private(set) var syncError: LoadFailure?

    var copyTargetId = ""
    var copyName = ""
    private(set) var isCopySheetPresented = false
    private(set) var isCopying = false
    private(set) var copyFieldError: String?
    private(set) var copyError: LoadFailure?

    private(set) var isArchiveDialogPresented = false
    private(set) var isArchiving = false
    private(set) var archiveError: LoadFailure?

    private let connection: ConnectionModel
    private let onCopySuccess: (@MainActor (AgentDetail) -> Void)?
    private let onArchiveSuccess: (@MainActor () -> Void)?
    private var loadGeneration = 0

    init(
        connection: ConnectionModel,
        agentId: String,
        onCopySuccess: (@MainActor (AgentDetail) -> Void)? = nil,
        onArchiveSuccess: (@MainActor () -> Void)? = nil
    ) {
        self.connection = connection
        self.agentId = agentId
        self.onCopySuccess = onCopySuccess
        self.onArchiveSuccess = onArchiveSuccess
    }

    func load() async {
        loadGeneration += 1
        let generation = loadGeneration
        state = .loading

        do {
            guard let client = connection.makeClient() else {
                if generation == loadGeneration {
                    state = .failed(LoadFailure(.network))
                }
                return
            }
            let detail = try await client.fetchAgentDetail(id: agentId)
            guard !Task.isCancelled, generation == loadGeneration else { return }
            state = .loaded(detail)
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled || generation != loadGeneration {
                return
            }
            state = .failed(LoadFailure(error))
        } catch {
            guard !Task.isCancelled, generation == loadGeneration else { return }
            state = .failed(LoadFailure(.network))
        }
    }

    // MARK: - Sync

    func sync() async {
        guard !isSyncing else { return }
        isSyncing = true
        syncSuccessMessage = nil
        syncError = nil
        defer { isSyncing = false }

        do {
            guard let client = connection.makeClient() else {
                syncError = LoadFailure(.network)
                announceFailure("同步失败", error: syncError)
                return
            }
            let detail = try await client.syncAgent(id: agentId)
            guard !Task.isCancelled else { return }
            state = .loaded(detail)
            syncSuccessMessage = "同步成功。"
            LimeAccessibility.announce("同步成功")
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled { return }
            syncError = LoadFailure(error)
            announceFailure("同步失败", error: syncError)
        } catch {
            guard !Task.isCancelled else { return }
            syncError = LoadFailure(.network)
            announceFailure("同步失败", error: syncError)
        }
    }

    // MARK: - Copy

    func setCopyTargetId(_ value: String) {
        copyTargetId = value
        copyFieldError = nil
    }

    func setCopyName(_ value: String) {
        copyName = value
    }

    func openCopy() {
        guard !isCopying, !isArchiving else { return }
        copyTargetId = ""
        copyName = ""
        copyFieldError = nil
        copyError = nil
        isCopySheetPresented = true
    }

    func closeCopy() {
        guard !isCopying else { return }
        isCopySheetPresented = false
        copyError = nil
    }

    func submitCopy() async {
        guard !isCopying, !isArchiving else { return }
        let targetId = copyTargetId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !targetId.isEmpty else {
            copyFieldError = "请输入目标 id。"
            LimeAccessibility.announce("无法复制：请输入目标 id")
            return
        }
        let name = copyName.trimmingCharacters(in: .whitespacesAndNewlines)
        isCopying = true
        copyFieldError = nil
        copyError = nil
        defer { isCopying = false }

        do {
            guard let client = connection.makeClient() else {
                copyError = LoadFailure(.network)
                announceFailure("复制失败", error: copyError)
                return
            }
            let detail = try await client.copyAgent(
                id: agentId,
                targetId: targetId,
                name: name.isEmpty ? nil : name
            )
            guard !Task.isCancelled else { return }
            isCopySheetPresented = false
            onCopySuccess?(detail)
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled { return }
            copyError = LoadFailure(error)
            announceFailure("复制失败", error: copyError)
        } catch {
            guard !Task.isCancelled else { return }
            copyError = LoadFailure(.network)
            announceFailure("复制失败", error: copyError)
        }
    }

    // MARK: - Archive

    func openArchive() {
        guard !isCopying, !isArchiving else { return }
        archiveError = nil
        isArchiveDialogPresented = true
    }

    func closeArchive() {
        guard !isArchiving else { return }
        isArchiveDialogPresented = false
        archiveError = nil
    }

    func confirmArchive() async {
        guard !isArchiving, !isCopying else { return }
        isArchiving = true
        archiveError = nil
        defer { isArchiving = false }

        do {
            guard let client = connection.makeClient() else {
                archiveError = LoadFailure(.network)
                announceFailure("归档失败", error: archiveError)
                return
            }
            try await client.archiveAgent(id: agentId)
            guard !Task.isCancelled else { return }
            isArchiveDialogPresented = false
            LimeAccessibility.announce("已归档 \(agentId)")
            onArchiveSuccess?()
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled { return }
            archiveError = LoadFailure(error)
            announceFailure("归档失败", error: archiveError)
        } catch {
            guard !Task.isCancelled else { return }
            archiveError = LoadFailure(.network)
            announceFailure("归档失败", error: archiveError)
        }
    }

    private func announceFailure(_ prefix: String, error: LoadFailure?) {
        guard let error else { return }
        let hint = error.hint ?? ""
        LimeAccessibility.announce(hint.isEmpty ? "\(prefix)：\(error.message)" : "\(prefix)：\(error.message)，\(hint)")
    }
}

extension AgentConfig {
    var kindLabel: String {
        switch kind {
        case "conversational":
            return "会话型"
        case "tool":
            return "工具型"
        case "program":
            return "程序型"
        default:
            return kind
        }
    }
}
