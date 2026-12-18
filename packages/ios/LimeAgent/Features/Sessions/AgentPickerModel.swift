import Foundation
import Observation

enum AgentPickerState: Equatable {
    case loading
    case loaded([AgentSummary])
    case failed(LoadFailure)
}

@MainActor
@Observable
final class AgentPickerModel {
    private(set) var state: AgentPickerState = .loading

    private let connection: ConnectionModel

    init(connection: ConnectionModel) {
        self.connection = connection
    }

    func reset() {
        state = .loading
    }

    func load() async {
        state = .loading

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
