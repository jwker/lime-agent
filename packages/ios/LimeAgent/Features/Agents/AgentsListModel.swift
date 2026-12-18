import Foundation
import Observation

enum AgentsListState: Equatable {
    case loading
    case loaded([AgentSummary])
    case failed(LoadFailure)
}

@MainActor
@Observable
final class AgentsListModel {
    private(set) var state: AgentsListState = .loading

    private let connection: ConnectionModel
    private var didAutoLoad = false

    init(connection: ConnectionModel) {
        self.connection = connection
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
            let agents = try await client.fetchAgents()
            guard !Task.isCancelled else { return }
            state = .loaded(agents)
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
