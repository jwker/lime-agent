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
    private let session: URLSession
    let remoteImageLoader: RemoteImageLoader

    init(
        serverAddress: String,
        token: String,
        session: URLSession
    ) {
        self.serverAddress = serverAddress
        self.token = token
        self.session = session
        self.remoteImageLoader = RemoteImageLoader(session: session)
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
