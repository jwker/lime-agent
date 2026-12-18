import Foundation
import Observation

@MainActor
@Observable
final class SettingsModel {
    var serverAddressDraft: String

    private(set) var isVerifying = false
    private(set) var isSaving = false
    private(set) var statusMessage: String?
    private(set) var errorMessage: String?
    private(set) var errorHint: String?

    let connection: ConnectionModel
    let version: AppVersion

    init(connection: ConnectionModel, version: AppVersion) {
        self.connection = connection
        self.version = version
        self.serverAddressDraft = connection.serverAddress
    }

    var connectionState: ConnectionState {
        connection.state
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

    var hasAddressChanges: Bool {
        ServerAddress.normalize(serverAddressDraft) != connection.serverAddress
    }

    var isBusy: Bool {
        isVerifying || isSaving
    }

    var versionText: String {
        version.displayText
    }

    func clearMessage() {
        statusMessage = nil
        errorMessage = nil
        errorHint = nil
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

    func saveAddressAndVerify() async {
        guard !isBusy else { return }
        clearMessage()

        guard
            let normalized = ServerAddress.normalize(serverAddressDraft),
            let url = URL(string: normalized)
        else {
            errorMessage = "请输入有效的服务器地址。"
            return
        }

        isSaving = true
        defer { isSaving = false }

        do {
            try await connection.verifyCandidate(at: url)
            guard !Task.isCancelled else { return }
            connection.saveServerAddress(normalized)
            connection.markConnected()
            serverAddressDraft = normalized
            statusMessage = "已保存并通过验证。"
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if Task.isCancelled { return }
            errorMessage = error.userMessage
            errorHint = error.hint
        } catch {
            errorMessage = LimeError.network.userMessage
        }
    }
}
