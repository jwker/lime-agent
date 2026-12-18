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

    private let connection: ConnectionModel
    private var loadGeneration = 0

    init(connection: ConnectionModel, agentId: String) {
        self.connection = connection
        self.agentId = agentId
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
}

extension AgentConfig {
    var kindLabel: String {
        switch kind {
        case "conversational":
            return "对话型"
        case "tool":
            return "工具型"
        case "program":
            return "程序型"
        default:
            return kind
        }
    }
}
