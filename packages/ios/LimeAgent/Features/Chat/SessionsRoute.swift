import Foundation

enum SessionsRoute: Hashable {
    case chat(
        agentId: String,
        agentName: String,
        sessionId: String?,
        isDirectModel: Bool = false,
        agentIcon: String? = nil
    )
    case detail(agentId: String, agentName: String)
    case edit(agentId: String)
    case files(agentId: String, agentName: String)
    case file(agentId: String, agentName: String, path: String)
}
