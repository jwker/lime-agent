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

    private let tokenStore: TokenStore
    private let addressStore: ServerAddressStore

    init(
        tokenStore: TokenStore,
        addressStore: ServerAddressStore,
        session: URLSession = .shared
    ) {
        self.tokenStore = tokenStore
        self.addressStore = addressStore

        let savedToken: String?
        do {
            savedToken = try tokenStore.read()
        } catch {
            savedToken = nil
        }
        let hasSavedToken = !(savedToken ?? "").isEmpty
        let hasSavedAddress = !(addressStore.address ?? "").isEmpty
        self.route = (hasSavedToken && hasSavedAddress) ? .home : .login

        let loginModel = LoginModel(
            tokenStore: tokenStore,
            addressStore: addressStore,
            session: session
        )
        self.login = loginModel
        loginModel.onAuthenticated = { [weak self] in
            self?.route = .home
        }
    }

    var connectedServerAddress: String {
        addressStore.address ?? ""
    }

    static func live() -> AppModel {
        AppModel(
            tokenStore: KeychainTokenStore(),
            addressStore: UserDefaultsServerAddressStore(),
            session: .shared
        )
    }
}
