import Foundation
import Observation

@MainActor
@Observable
final class AppModel {
    enum Route: Equatable {
        case login
        case home
    }

    private(set) var route: Route
    let registry: ServerRegistry
    let login: LoginModel
    private(set) var home: HomeModel?

    private let session: URLSession
    private let version: AppVersion

    init(
        registry: ServerRegistry,
        session: URLSession = .shared,
        version: AppVersion = .live()
    ) {
        self.registry = registry
        self.session = session
        self.version = version

        let login = LoginModel(
            registry: registry,
            session: session,
            showsSavedServers: true
        )
        self.login = login
        self.route = .login
        self.home = nil

        login.onAuthenticated = { [weak self] serverAddress, token in
            self?.switchToServer(address: serverAddress, token: token)
        }

        if let activeServer = registry.activeServer,
           let token = registry.token(for: activeServer) {
            enterHome(serverAddress: activeServer, token: token)
        } else if registry.activeServer != nil {
            registry.setActive(nil)
        }
    }

    var connectedServerAddress: String {
        home?.connection.serverAddress ?? registry.activeServer ?? ""
    }

    static func live() -> AppModel {
        AppModel(
            registry: .live(),
            session: .shared,
            version: .live()
        )
    }

    private func makeLoginModel(
        prefillAddress: String,
        notice: String?
    ) -> LoginModel {
        let model = LoginModel(
            registry: registry,
            session: session,
            showsSavedServers: false,
            initialServerAddress: prefillAddress,
            initialNotice: notice
        )
        model.onAuthenticated = { [weak self] serverAddress, token in
            self?.switchToServer(address: serverAddress, token: token)
        }
        return model
    }

    private func switchToServer(address: String, token: String) {
        leaveHome()
        registry.setActive(address)
        enterHome(serverAddress: address, token: token)
    }

    private func enterHome(serverAddress: String, token: String) {
        let session = self.session
        let registry = self.registry
        let home = HomeModel(
            serverAddress: serverAddress,
            token: token,
            session: session,
            version: version,
            registry: registry,
            makeLoginModel: { [weak self] prefillAddress, notice in
                guard let self else {
                    return LoginModel(
                        registry: registry,
                        session: session,
                        showsSavedServers: false,
                        initialServerAddress: prefillAddress,
                        initialNotice: notice
                    )
                }
                return self.makeLoginModel(prefillAddress: prefillAddress, notice: notice)
            },
            onExit: { [weak self] reason in
                self?.handleExit(reason)
            },
            onSwitchServer: { [weak self] address, token in
                self?.switchToServer(address: address, token: token)
            }
        )
        self.home = home
        route = .home
    }

    private func handleExit(_ reason: HomeExitReason) {
        guard let current = home else { return }
        let serverAddress = current.connection.serverAddress
        leaveHome()

        switch reason {
        case .logout:
            registry.removeServer(serverAddress)
            login.resetForLogout(serverAddress: serverAddress, notice: nil)
        case .tokenInvalid:
            registry.clearToken(for: serverAddress)
            registry.setActive(nil)
            login.resetForLogout(
                serverAddress: serverAddress,
                notice: "登录已失效，请重新输入访问令牌。"
            )
        }
        route = .login
    }

    private func leaveHome() {
        home?.cancelAll()
        clearPreviewCookies()
        home = nil
    }

    private func clearPreviewCookies() {
        let storage = session.configuration.httpCookieStorage ?? .shared
        for cookie in storage.cookies ?? [] where cookie.name == "lime_preview" {
            storage.deleteCookie(cookie)
        }
    }
}
