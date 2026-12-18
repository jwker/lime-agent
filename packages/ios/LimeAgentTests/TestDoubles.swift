import Foundation
@testable import LimeAgent

final class FakeTokenStore: TokenStore {
    var stored: String?
    var saveError: Error?
    private(set) var saveCalls: [String] = []
    private(set) var deleteCalls = 0

    init(stored: String? = nil) {
        self.stored = stored
    }

    func read() throws -> String? {
        return stored
    }

    func save(_ token: String) throws {
        if let saveError {
            throw saveError
        }
        saveCalls.append(token)
        stored = token
    }

    func delete() throws {
        deleteCalls += 1
        stored = nil
    }
}

final class FakeAddressStore: ServerAddressStore {
    var address: String?

    init(address: String? = nil) {
        self.address = address
    }
}
