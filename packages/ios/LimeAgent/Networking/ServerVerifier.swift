import Foundation

struct ServerVerifier: Sendable {
    let session: URLSession

    func verify(address: String, token: String) async throws {
        guard let url = URL(string: address) else {
            throw LimeError.network
        }
        let client = LimeClient(baseURL: url, token: token, session: session)
        try await client.verify()
    }
}
