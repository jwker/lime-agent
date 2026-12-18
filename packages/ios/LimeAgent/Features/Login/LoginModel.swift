import Foundation
import Observation

@MainActor
@Observable
final class LoginModel {
    var serverAddress: String = ""
    var token: String = ""
    private(set) var isSubmitting = false
    private(set) var errorMessage: String?
    private(set) var errorHint: String?
    private(set) var noticeMessage: String?

    var onAuthenticated: ((_ serverAddress: String, _ token: String) -> Void)?

    private let tokenStore: TokenStore
    private let addressStore: ServerAddressStore
    private let session: URLSession

    init(
        tokenStore: TokenStore,
        addressStore: ServerAddressStore,
        session: URLSession = .shared
    ) {
        self.tokenStore = tokenStore
        self.addressStore = addressStore
        self.session = session
        self.serverAddress = addressStore.address ?? ""
    }

    func resetForLogout(serverAddress: String, notice: String?) {
        self.serverAddress = serverAddress
        token = ""
        errorMessage = nil
        errorHint = nil
        noticeMessage = notice
    }

    func submit() async {
        guard !isSubmitting else { return }
        errorMessage = nil
        errorHint = nil
        noticeMessage = nil

        guard
            let normalizedAddress = ServerAddress.normalize(serverAddress),
            let baseURL = URL(string: normalizedAddress)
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

        let client = LimeClient(baseURL: baseURL, token: trimmedToken, session: session)
        do {
            try await client.verify()
            guard !Task.isCancelled else { return }

            do {
                try tokenStore.save(trimmedToken)
            } catch {
                errorMessage = "无法保存登录信息，请重试。"
                errorHint = nil
                return
            }

            addressStore.address = normalizedAddress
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
}
