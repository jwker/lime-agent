import Foundation
import Observation

enum SessionListState: Equatable {
    case loading
    case loaded([ChatSessionSummary])
    case failed(LoadFailure)
}

struct SessionGroup: Equatable, Identifiable {
    enum Kind: Hashable {
        case running
        case recent
    }

    let kind: Kind
    let sessions: [ChatSessionSummary]

    var id: Kind { kind }

    var title: String? {
        switch kind {
        case .running:
            return "进行中"
        case .recent:
            return nil
        }
    }
}

@MainActor
@Observable
final class SessionListModel {
    static let sessionNameMaxLength = 80
    private static let sessionNameHint = "会话名称去除首尾空白后至少需要 1 个字符，最多 80 个字符。"

    private(set) var state: SessionListState = .loading
    private(set) var renameError: LoadFailure?

    private let connection: ConnectionModel
    private let agentId: String?
    private let fallbackAgent: AgentTarget?
    private let onSessionRenamed: (@MainActor (ChatSessionSummary) -> Void)?
    private var didAutoLoad = false
    private var renameRevision = 0
    private var nameOverrides: [SessionIdentity: NameOverride] = [:]

    private struct SessionIdentity: Hashable {
        let agentId: String
        let sessionId: String
    }

    private struct NameOverride {
        let name: String
        let nameSource: SessionNameSource
        let revision: Int
    }

    init(
        connection: ConnectionModel,
        agentId: String? = nil,
        fallbackAgent: AgentTarget? = nil,
        onSessionRenamed: (@MainActor (ChatSessionSummary) -> Void)? = nil
    ) {
        self.connection = connection
        self.agentId = agentId
        self.fallbackAgent = fallbackAgent
        self.onSessionRenamed = onSessionRenamed
    }

    var groups: [SessionGroup] {
        guard case .loaded(let sessions) = state else { return [] }

        let running = sessions.filter { $0.running }
        let recent = sessions.filter { !$0.running }
        var groups: [SessionGroup] = []
        if !running.isEmpty {
            groups.append(SessionGroup(kind: .running, sessions: running))
        }
        if !recent.isEmpty {
            groups.append(SessionGroup(kind: .recent, sessions: recent))
        }
        return groups
    }

    func loadIfNeeded() async {
        guard !didAutoLoad else { return }
        didAutoLoad = true
        await load()
        if Task.isCancelled {
            didAutoLoad = false
        }
    }

    func load() async {
        await fetch(showsLoading: true)
    }

    func refresh() async {
        await fetch(showsLoading: false)
    }

    // MARK: - Rename

    static func normalizeSessionName(_ raw: String) -> String {
        raw.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
    }

    func clearRenameError() {
        renameError = nil
    }

    @discardableResult
    func renameSession(_ session: ChatSessionSummary, to name: String?) async -> Bool {
        renameError = nil
        let targetName: String?
        if let name {
            let normalized = Self.normalizeSessionName(name)
            if normalized.isEmpty {
                setRenameFailure(LoadFailure(
                    message: "会话名称不能为空。",
                    hint: Self.sessionNameHint
                ))
                return false
            }
            if normalized.unicodeScalars.count > Self.sessionNameMaxLength {
                setRenameFailure(LoadFailure(
                    message: "会话名称不能超过 \(Self.sessionNameMaxLength) 个字符。",
                    hint: Self.sessionNameHint
                ))
                return false
            }
            if normalized == session.name {
                return true
            }
            targetName = normalized
        } else {
            if session.nameSource != .custom {
                return true
            }
            targetName = nil
        }

        do {
            guard let client = connection.makeClient() else {
                setRenameFailure(LoadFailure(.network))
                return false
            }
            let response = try await client.renameChatSession(
                agentId: session.agent.id,
                sessionId: session.id,
                name: targetName
            )
            guard !Task.isCancelled else { return false }
            let updated = session.withName(response.name, nameSource: response.nameSource)
            applyRenamedSession(updated)
            onSessionRenamed?(updated)
            return true
        } catch is CancellationError {
            return false
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled { return false }
            setRenameFailure(LoadFailure(error))
            return false
        } catch {
            guard !Task.isCancelled else { return false }
            setRenameFailure(LoadFailure(.network))
            return false
        }
    }

    func applyRenamedSession(_ updated: ChatSessionSummary) {
        renameRevision += 1
        nameOverrides[Self.identity(of: updated)] = NameOverride(
            name: updated.name,
            nameSource: updated.nameSource,
            revision: renameRevision
        )
        guard case .loaded(let sessions) = state,
              let index = sessions.firstIndex(where: {
                  $0.id == updated.id && $0.agent.id == updated.agent.id
              })
        else { return }
        var next = sessions
        next[index] = next[index].withName(updated.name, nameSource: updated.nameSource)
        state = .loaded(next)
    }

    private static func identity(of session: ChatSessionSummary) -> SessionIdentity {
        SessionIdentity(agentId: session.agent.id, sessionId: session.id)
    }

    private func setRenameFailure(_ failure: LoadFailure) {
        renameError = failure
        let hint = failure.hint ?? ""
        LimeAccessibility.announce(
            hint.isEmpty
                ? "重命名失败：\(failure.message)"
                : "重命名失败：\(failure.message)，\(hint)"
        )
    }

    private func applyingNameOverrides(
        to sessions: [ChatSessionSummary],
        requestRevision: Int
    ) -> [ChatSessionSummary] {
        sessions.map { session in
            let key = Self.identity(of: session)
            guard let override = nameOverrides[key] else { return session }
            if override.revision > requestRevision {
                return session.withName(override.name, nameSource: override.nameSource)
            }
            nameOverrides.removeValue(forKey: key)
            return session
        }
    }

    private func fetch(showsLoading: Bool) async {
        let requestRevision = renameRevision
        if showsLoading {
            state = .loading
        }

        do {
            guard let client = connection.makeClient() else {
                state = .failed(LoadFailure(.network))
                return
            }
            let sessions: [ChatSessionSummary]
            if let agentId {
                sessions = try await client.fetchChatSessions(
                    agentId: agentId,
                    fallbackAgent: fallbackAgent
                )
            } else {
                sessions = try await client.fetchChatSessions()
            }
            guard !Task.isCancelled else { return }
            state = .loaded(
                applyingNameOverrides(to: sessions, requestRevision: requestRevision)
            )
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled { return }
            state = .failed(LoadFailure(error))
        } catch {
            state = .failed(LoadFailure(.network))
        }
    }
}
