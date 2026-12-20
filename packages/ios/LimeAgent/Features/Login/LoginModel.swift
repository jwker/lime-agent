import Foundation
import Observation

@MainActor
@Observable
final class LoginModel {
    var serverAddress: String
    var token: String = ""
    private(set) var isSubmitting = false
    private(set) var switchingAddress: String?
    private(set) var errorMessage: String?
    private(set) var errorHint: String?
    private(set) var noticeMessage: String?
    let showsSavedServers: Bool

    var onAuthenticated: ((_ serverAddress: String, _ token: String) -> Void)?

    private let registry: ServerRegistry
    private let verifier: ServerVerifier

    init(
        registry: ServerRegistry,
        session: URLSession = .shared,
        showsSavedServers: Bool = true,
        initialServerAddress: String? = nil,
        initialNotice: String? = nil
    ) {
        self.registry = registry
        self.verifier = ServerVerifier(session: session)
        self.showsSavedServers = showsSavedServers
        self.serverAddress = initialServerAddress ?? registry.lastServerAddress ?? ""
        self.noticeMessage = initialNotice
    }

    var savedServers: [SavedServer] {
        registry.savedServers
    }

    var isBusy: Bool {
        isSubmitting || switchingAddress != nil
    }

    func resetForLogout(serverAddress: String, notice: String?) {
        self.serverAddress = serverAddress
        token = ""
        switchingAddress = nil
        errorMessage = nil
        errorHint = nil
        noticeMessage = notice
    }

    func submit() async {
        guard !isBusy else { return }
        errorMessage = nil
        errorHint = nil
        noticeMessage = nil

        guard
            let normalizedAddress = ServerAddress.normalize(serverAddress),
            let _ = URL(string: normalizedAddress)
        else {
            errorMessage = "请输入有效的服务器地址。"
            return
        }

        let trimmedToken = token.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmedToken.isEmpty else {
            errorMessage = "请输入访问令牌。"
            return
        }

        isSubmitting = true
        defer { isSubmitting = false }

        do {
            try await verifier.verify(address: normalizedAddress, token: trimmedToken)
            guard !Task.isCancelled else { return }

            do {
                try registry.save(address: normalizedAddress, token: trimmedToken)
            } catch {
                errorMessage = "无法保存登录信息，请重试。"
                errorHint = nil
                return
            }

            token = ""
            onAuthenticated?(normalizedAddress, trimmedToken)
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            errorMessage = error.userMessage
            errorHint = error.hint
        } catch {
            errorMessage = LimeError.network.userMessage
            errorHint = nil
        }
    }

    func selectSavedServer(_ address: String) async {
        guard !isBusy else { return }
        errorMessage = nil
        errorHint = nil
        noticeMessage = nil

        guard let savedToken = registry.token(for: address) else {
            serverAddress = address
            token = ""
            return
        }

        switchingAddress = address
        defer { switchingAddress = nil }

        do {
            try await verifier.verify(address: address, token: savedToken)
            guard !Task.isCancelled else { return }
            token = ""
            onAuthenticated?(address, savedToken)
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized {
                registry.clearToken(for: address)
                serverAddress = address
                token = ""
            }
            errorMessage = error.userMessage
            errorHint = error.hint
        } catch {
            errorMessage = LimeError.network.userMessage
            errorHint = nil
        }
    }
}
