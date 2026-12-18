import Foundation

enum SessionsRoute: Hashable {
    case chat(agentId: String, agentName: String, sessionId: String?)
}
