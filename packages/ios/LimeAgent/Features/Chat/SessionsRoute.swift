import Foundation

enum SessionsRoute: Hashable {
    case chat(agentId: String, agentName: String, sessionId: String?)
    case detail(agentId: String, agentName: String)
    case edit(agentId: String)
    case files(agentId: String, agentName: String)
    case file(agentId: String, agentName: String, path: String)
}
