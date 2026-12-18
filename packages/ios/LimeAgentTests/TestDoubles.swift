import Foundation
import Testing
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


@MainActor
func waitUntil(_ condition: @MainActor () -> Bool) async {
    for _ in 0..<1000 {
        if condition() { return }
        try? await Task.sleep(for: .milliseconds(1))
    }
    Issue.record("Condition was not satisfied")
}
