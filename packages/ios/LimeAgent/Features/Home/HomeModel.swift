import Foundation
import Observation
import SwiftUI

enum LogoutReason: Equatable, Sendable {
    case userInitiated
    case sessionExpired
}

@MainActor
@Observable
final class HomeModel {
    enum Tab: Hashable {
        case sessions
        case agents
    }

    var selectedTab: Tab = .sessions
    var sessionsPath: [SessionsRoute] = []
    var agentsPath: [AgentsRoute] = []
    var isSettingsPresented = false
    var isAgentPickerPresented = false

    let connection: ConnectionModel
    let settings: SettingsModel
    let sessionList: SessionListModel
    let agentPicker: AgentPickerModel
    let agentsList: AgentsListModel

    var onLogout: ((LogoutReason) -> Void)?

    private let tasks = TaskScope()

    init(
        serverAddress: String,
        token: String,
        addressStore: ServerAddressStore,
        session: URLSession,
        version: AppVersion = .live()
    ) {
        let connection = ConnectionModel(
            serverAddress: serverAddress,
            token: token,
            addressStore: addressStore,
            session: session
        )
        self.connection = connection
        self.settings = SettingsModel(connection: connection, version: version)
        self.sessionList = SessionListModel(connection: connection)
        self.agentPicker = AgentPickerModel(connection: connection)
        self.agentsList = AgentsListModel(connection: connection)
        connection.onUnauthorized = { [weak self] in
            self?.onLogout?(.sessionExpired)
        }
    }

    func launch(_ operation: @escaping @MainActor () async -> Void) {
        tasks.launch(operation)
    }

    func openSettings() {
        isSettingsPresented = true
    }

    func openAgentPicker() {
        agentPicker.reset()
        isAgentPickerPresented = true
    }

    func selectAgent(_ agent: AgentSummary) {
        isAgentPickerPresented = false
        sessionsPath.append(.chat(agentId: agent.id, agentName: agent.name, sessionId: nil))
    }

    func openSession(_ session: ChatSessionSummary) {
        sessionsPath.append(.chat(
            agentId: session.agent.id,
            agentName: session.agent.name,
            sessionId: session.id
        ))
    }

    func goToAgents() {
        isAgentPickerPresented = false
        selectedTab = .agents
    }

    func openAgentDetail(_ agent: AgentSummary) {
        agentsPath.append(.detail(agentId: agent.id, agentName: agent.name))
    }

    func showAgentDetail(agentId: String, agentName: String) {
        selectedTab = .agents
        agentsPath = [.detail(agentId: agentId, agentName: agentName)]
    }

    func switchChatSession(to route: SessionsRoute) {
        if let lastIndex = sessionsPath.indices.last {
            sessionsPath[lastIndex] = route
        } else {
            sessionsPath = [route]
        }
    }

    func startSession(agentId: String, agentName: String) {
        selectedTab = .sessions
        sessionsPath = [.chat(agentId: agentId, agentName: agentName, sessionId: nil)]
    }

    func showCopiedAgent(agentId: String, agentName: String) {
        selectedTab = .agents
        let route = AgentsRoute.detail(agentId: agentId, agentName: agentName)
        if agentsPath.isEmpty {
            agentsPath = [route]
        } else {
            agentsPath[agentsPath.count - 1] = route
        }
        launch { [agentsList] in
            await agentsList.refresh()
        }
    }

    func returnToAgentsAfterArchive() {
        selectedTab = .agents
        agentsPath = []
        launch { [agentsList] in
            await agentsList.refresh()
        }
    }

    func makeAgentDetailModel(agentId: String) -> AgentDetailModel {
        AgentDetailModel(
            connection: connection,
            agentId: agentId,
            onCopySuccess: { [weak self] detail in
                self?.showCopiedAgent(
                    agentId: detail.config.id,
                    agentName: detail.config.name
                )
            },
            onArchiveSuccess: { [weak self] in
                self?.returnToAgentsAfterArchive()
            }
        )
    }

    func retryConnection() async {
        do {
            try await connection.verifyCurrent()
        } catch let error as LimeError where !error.isUnauthorized {
            connection.markUnreachable(error.userMessage)
        } catch {
            // Network failures update state in ConnectionModel; 401 triggers global logout.
        }
    }

    func logout() {
        onLogout?(.userInitiated)
    }

    func cancelAll() {
        tasks.cancelAll()
    }
}
