import Foundation

enum AgentsRoute: Hashable {
    case detail(agentId: String, agentName: String)
    case create
    case edit(agentId: String)
    case files(agentId: String, agentName: String)
    case file(agentId: String, agentName: String, path: String)
}
