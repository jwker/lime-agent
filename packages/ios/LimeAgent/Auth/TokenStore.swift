import Foundation

protocol TokenStore {
    func read(for serverAddress: String) throws -> String?
    func save(_ token: String, for serverAddress: String) throws
    func delete(for serverAddress: String) throws
}

struct TokenStoreError: Error, Equatable {
    let status: OSStatus
}
