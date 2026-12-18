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
    let login: LoginModel
    private(set) var home: HomeModel?

    private let tokenStore: TokenStore
    private let addressStore: ServerAddressStore
    private let session: URLSession
    private let version: AppVersion

    init(
        tokenStore: TokenStore,
        addressStore: ServerAddressStore,
        session: URLSession = .shared,
        version: AppVersion = .live()
    ) {
        self.tokenStore = tokenStore
        self.addressStore = addressStore
        self.session = session
        self.version = version

        let savedToken: String?
        do {
            savedToken = try tokenStore.read()
        } catch {
            savedToken = nil
        }
        let savedAddress = addressStore.address
        let login = LoginModel(
            tokenStore: tokenStore,
            addressStore: addressStore,
            session: session
        )
        self.login = login
        self.route = .login
        self.home = nil

        login.onAuthenticated = { [weak self] serverAddress, token in
            self?.enterHome(serverAddress: serverAddress, token: token)
        }

        if let savedToken, !savedToken.isEmpty, let savedAddress, !savedAddress.isEmpty {
            enterHome(serverAddress: savedAddress, token: savedToken)
        }
    }

    var connectedServerAddress: String {
        home?.connection.serverAddress ?? addressStore.address ?? ""
    }

    static func live() -> AppModel {
        AppModel(
            tokenStore: KeychainTokenStore(),
            addressStore: UserDefaultsServerAddressStore(),
            session: .shared,
            version: .live()
        )
    }

    private func enterHome(serverAddress: String, token: String) {
        let home = HomeModel(
            serverAddress: serverAddress,
            token: token,
            addressStore: addressStore,
            session: session,
            version: version
        )
        home.onLogout = { [weak self] reason in
            self?.logout(reason: reason)
        }
        self.home = home
        route = .home
    }

    private func logout(reason: LogoutReason) {
        let previousAddress = home?.connection.serverAddress
            ?? addressStore.address
            ?? login.serverAddress

        home?.cancelAll()
        home = nil
        try? tokenStore.delete()
        login.resetForLogout(
            serverAddress: previousAddress,
            notice: reason == .sessionExpired ? "登录已失效，请重新输入访问令牌。" : nil
        )
        route = .login
    }
}
