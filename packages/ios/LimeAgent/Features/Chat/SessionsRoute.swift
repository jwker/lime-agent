import Foundation

struct ChatDraftFork: Hashable, Sendable {
    let sourceSessionId: String
    let sessionName: String
}

enum SessionsRoute: Hashable {
    case chat(
        agentId: String,
        agentName: String,
        sessionId: String?,
        isDirectModel: Bool = false,
        agentIcon: String? = nil,
        draftText: String? = nil,
        pendingFork: ChatDraftFork? = nil
    )
    case detail(agentId: String, agentName: String)
    case edit(agentId: String)
    case files(agentId: String, agentName: String)
    case file(agentId: String, agentName: String, path: String)
}
