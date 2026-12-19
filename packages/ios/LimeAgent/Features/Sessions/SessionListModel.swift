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
    private(set) var state: SessionListState = .loading

    private let connection: ConnectionModel
    private let agentId: String?
    private var didAutoLoad = false

    init(connection: ConnectionModel, agentId: String? = nil) {
        self.connection = connection
        self.agentId = agentId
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

    private func fetch(showsLoading: Bool) async {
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
                sessions = try await client.fetchChatSessions(agentId: agentId)
            } else {
                sessions = try await client.fetchChatSessions()
            }
            guard !Task.isCancelled else { return }
            state = .loaded(sessions)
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
