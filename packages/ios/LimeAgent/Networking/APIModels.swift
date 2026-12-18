import Foundation

struct AgentSummary: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    let description: String
    let model: String
}

struct AgentTarget: Decodable, Equatable, Sendable {
    let id: String
    let name: String
}

struct ChatSessionSummary: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    let createdAt: String
    let running: Bool
    let agent: AgentTarget
}

struct AgentListResponse: Decodable, Sendable {
    let agents: [AgentSummary]
}

struct ChatSessionsResponse: Decodable, Sendable {
    let sessions: [ChatSessionSummary]
}
