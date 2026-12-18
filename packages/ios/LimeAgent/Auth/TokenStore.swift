import Foundation

protocol TokenStore {
    func read() throws -> String?
    func save(_ token: String) throws
    func delete() throws
}

struct TokenStoreError: Error, Equatable {
    let status: OSStatus
}
