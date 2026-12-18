import Foundation

enum AgentsRoute: Hashable {
    case detail(agentId: String, agentName: String)
    case create
    case edit(agentId: String)
}
