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
    var sessionsPath = NavigationPath()
    var agentsPath = NavigationPath()
    var isSettingsPresented = false

    let connection: ConnectionModel
    let settings: SettingsModel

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
