import Foundation
import Observation

struct LoginSheet: Identifiable {
    let id = UUID()
    let title: String
    let model: LoginModel
}

@MainActor
@Observable
final class SettingsModel {
    struct SavedServerRow: Identifiable, Equatable {
        let address: String
        let isCurrent: Bool
        let needsRelogin: Bool

        var id: String { address }
    }

    private(set) var isVerifying = false
    private(set) var switchingAddress: String?
    private(set) var statusMessage: String?
    private(set) var errorMessage: String?
    private(set) var errorHint: String?
    var loginSheet: LoginSheet?

    let connection: ConnectionModel
    let version: AppVersion

    private let registry: ServerRegistry
    private let verifier: ServerVerifier
    private let makeLoginModel: (_ prefillAddress: String, _ notice: String?) -> LoginModel
    private let onSwitchServer: (_ address: String, _ token: String) -> Void

    init(
        connection: ConnectionModel,
        version: AppVersion,
        registry: ServerRegistry,
        verifier: ServerVerifier,
        makeLoginModel: @escaping (_ prefillAddress: String, _ notice: String?) -> LoginModel,
        onSwitchServer: @escaping (_ address: String, _ token: String) -> Void
    ) {
        self.connection = connection
        self.version = version
        self.registry = registry
        self.verifier = verifier
        self.makeLoginModel = makeLoginModel
        self.onSwitchServer = onSwitchServer
    }

    var connectionState: ConnectionState {
        connection.state
    }

    var serverAddress: String {
        connection.serverAddress
    }

    var connectionTitle: String {
        switch connection.state {
        case .connected:
            return "已连接"
        case .unreachable:
            return "无法连接"
        }
    }

    var connectionDetail: String {
        switch connection.state {
        case .connected:
            return "lime serve · 令牌验证通过"
        case .unreachable(let message):
            return message
        }
    }

    var savedServers: [SavedServerRow] {
        registry.savedServers.map { server in
            SavedServerRow(
                address: server.address,
                isCurrent: server.address == connection.serverAddress,
                needsRelogin: server.needsRelogin
            )
        }
    }

    var isBusy: Bool {
        isVerifying || switchingAddress != nil
    }

    var versionText: String {
        version.displayText
    }

    func clearMessage() {
        statusMessage = nil
        errorMessage = nil
        errorHint = nil
    }

    func clearStatus(_ message: String) {
        guard statusMessage == message else { return }
        statusMessage = nil
    }

    func reverify() async {
        guard !isBusy else { return }
        clearMessage()
        isVerifying = true
        defer { isVerifying = false }

        do {
            try await connection.verifyCurrent()
            guard !Task.isCancelled else { return }
            statusMessage = "验证成功，连接正常。"
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled { return }
            errorMessage = error.userMessage
            errorHint = error.hint
        } catch {
            errorMessage = LimeError.network.userMessage
        }
    }

    func switchToSavedServer(_ address: String) async {
        guard !isBusy, address != connection.serverAddress else { return }
        clearMessage()

        guard let token = registry.token(for: address) else {
            presentRelogin(address: address)
            return
        }

        switchingAddress = address
        defer { switchingAddress = nil }

        do {
            try await verifier.verify(address: address, token: token)
            guard !Task.isCancelled else { return }
            onSwitchServer(address, token)
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized {
                registry.clearToken(for: address)
                presentRelogin(
                    address: address,
                    notice: "该服务器的访问令牌已失效，请重新输入访问令牌。"
                )
            } else {
                errorMessage = error.userMessage
                errorHint = error.hint
            }
        } catch {
            errorMessage = LimeError.network.userMessage
        }
    }

    func removeServer(_ address: String) {
        guard address != connection.serverAddress else { return }
        registry.removeServer(address)
    }

    func presentAddServer() {
        loginSheet = LoginSheet(title: "添加服务器", model: makeLoginModel("", nil))
    }

    func presentRelogin(address: String, notice: String? = nil) {
        loginSheet = LoginSheet(
            title: "重新登录",
            model: makeLoginModel(address, notice)
        )
    }
}
