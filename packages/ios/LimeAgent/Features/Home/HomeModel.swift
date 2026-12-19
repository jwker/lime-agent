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
    private(set) var agentDetailRefreshToken = 0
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
        selectedTab = .sessions
        sessionsPath.append(.detail(agentId: agentId, agentName: agentName))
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
        let route = AgentsRoute.detail(agentId: agentId, agentName: agentName)
        if selectedTab == .sessions,
           let lastIndex = sessionsPath.indices.last,
           case .detail = sessionsPath[lastIndex] {
            sessionsPath[lastIndex] = .detail(agentId: agentId, agentName: agentName)
        } else {
            selectedTab = .agents
            if agentsPath.isEmpty {
                agentsPath = [route]
            } else {
                agentsPath[agentsPath.count - 1] = route
            }
        }
        refreshAgentsList()
        LimeAccessibility.announce("已复制 Agent：\(agentName)")
    }

    func returnToAgentsAfterArchive() {
        if selectedTab == .sessions,
           let last = sessionsPath.last,
           case .detail = last {
            sessionsPath.removeLast()
        }
        returnToAgentsList()
    }

    func openAgentCreate() {
        pushAgentRoute(.create)
    }

    func openAgentEdit(agentId: String) {
        if selectedTab == .sessions, case .detail = sessionsPath.last {
            sessionsPath.append(.edit(agentId: agentId))
        } else {
            pushAgentRoute(.edit(agentId: agentId))
        }
    }

    func openAgentFiles(agentId: String, agentName: String) {
        if selectedTab == .sessions, case .detail = sessionsPath.last {
            sessionsPath.append(.files(agentId: agentId, agentName: agentName))
        } else {
            pushAgentRoute(.files(agentId: agentId, agentName: agentName))
        }
    }

    func openSessionFiles(agentId: String, agentName: String) {
        selectedTab = .sessions
        sessionsPath.append(.files(agentId: agentId, agentName: agentName))
    }

    func openWorkspaceFile(agentId: String, agentName: String, path: String) {
        if selectedTab == .sessions {
            sessionsPath.append(.file(agentId: agentId, agentName: agentName, path: path))
        } else {
            pushAgentRoute(.file(agentId: agentId, agentName: agentName, path: path))
        }
    }

    func cancelAgentForm() {
        if selectedTab == .sessions,
           let last = sessionsPath.last,
           case .edit = last {
            sessionsPath.removeLast()
            return
        }
        guard let last = agentsPath.last else { return }
        switch last {
        case .create, .edit:
            agentsPath.removeLast()
        case .detail, .files, .file:
            return
        }
    }

    func returnToAgentDetailAfterEdit(_ detail: AgentDetail) {
        let route = SessionsRoute.detail(
            agentId: detail.config.id,
            agentName: detail.config.name
        )
        if selectedTab == .sessions,
           let last = sessionsPath.last,
           case .edit = last {
            sessionsPath.removeLast()
            if let previous = sessionsPath.indices.last,
               case .detail = sessionsPath[previous] {
                sessionsPath[previous] = route
            } else {
                sessionsPath.append(route)
            }
        } else {
            selectedTab = .agents
            agentsPath = [
                .detail(agentId: detail.config.id, agentName: detail.config.name),
            ]
        }
        agentDetailRefreshToken += 1
        refreshAgentsList()
    }

    private func pushAgentRoute(_ route: AgentsRoute) {
        selectedTab = .agents
        agentsPath.append(route)
    }

    private func returnToAgentsList() {
        selectedTab = .agents
        agentsPath = []
        refreshAgentsList()
    }

    private func refreshAgentsList() {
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

    func makeAgentFormModel(mode: AgentFormMode) -> AgentFormModel {
        AgentFormModel(connection: connection, mode: mode) { [weak self] outcome in
            guard let self else { return }
            switch outcome {
            case .created:
                self.returnToAgentsList()
            case .updated(let detail):
                self.returnToAgentDetailAfterEdit(detail)
            case .updatedWithSyncError:
                self.refreshAgentsList()
            }
        }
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
