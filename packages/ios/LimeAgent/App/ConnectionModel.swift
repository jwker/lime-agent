import Foundation
import Observation

enum ConnectionState: Equatable, Sendable {
    case connected
    case unreachable(message: String)
}

@MainActor
@Observable
final class ConnectionModel {
    private(set) var serverAddress: String
    private(set) var state: ConnectionState = .connected

    var onUnauthorized: (() -> Void)?

    private let token: String
    private let addressStore: ServerAddressStore
    private let session: URLSession

    init(
        serverAddress: String,
        token: String,
        addressStore: ServerAddressStore,
        session: URLSession
    ) {
        self.serverAddress = serverAddress
        self.token = token
        self.addressStore = addressStore
        self.session = session
    }

    var baseURL: URL? {
        URL(string: serverAddress)
    }

    func makeClient(baseURL: URL? = nil, triggersLogout: Bool = true) -> LimeClient? {
        guard let url = baseURL ?? self.baseURL else { return nil }
        let handler: @Sendable () async -> Void = { [weak self] in
            await self?.handleUnauthorized()
        }
        return LimeClient(
            baseURL: url,
            token: token,
            session: session,
            onUnauthorized: triggersLogout ? handler : nil
        )
    }

    func verifyCurrent() async throws {
        guard let client = makeClient() else {
            let error = LimeError.network
            state = .unreachable(message: error.userMessage)
            throw error
        }
        do {
            try await client.verify()
            state = .connected
        } catch let error as LimeError where error == .network {
            state = .unreachable(message: error.userMessage)
            throw error
        }
    }

    func verifyCandidate(at url: URL) async throws {
        guard let client = makeClient(baseURL: url, triggersLogout: false) else {
            throw LimeError.network
        }
        try await client.verify()
    }

    func saveServerAddress(_ normalized: String) {
        serverAddress = normalized
        addressStore.address = normalized
    }

    func markConnected() {
        state = .connected
    }

    func markUnreachable(_ message: String = LimeError.network.userMessage) {
        state = .unreachable(message: message)
    }

    private func handleUnauthorized() {
        onUnauthorized?()
    }
}
