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

func requestBodyData(of request: URLRequest) -> Data? {
    if let body = request.httpBody {
        return body
    }
    guard let stream = request.httpBodyStream else { return nil }
    stream.open()
    defer { stream.close() }
    var data = Data()
    var buffer = [UInt8](repeating: 0, count: 4096)
    while stream.hasBytesAvailable {
        let count = stream.read(&buffer, maxLength: buffer.count)
        if count <= 0 { break }
        data.append(buffer, count: count)
    }
    return data
}

func requestBodyJSON(_ request: URLRequest) throws -> [String: Any] {
    let data = try #require(requestBodyData(of: request), "Missing request body")
    return try #require(try JSONSerialization.jsonObject(with: data) as? [String: Any])
}


@MainActor
func waitUntil(_ condition: @MainActor () -> Bool) async {
    for _ in 0..<1000 {
        if condition() { return }
        try? await Task.sleep(for: .milliseconds(1))
    }
    Issue.record("Condition was not satisfied")
}

final class ManualPollClock: ChatPollClock, @unchecked Sendable {
    private final class Waiter: @unchecked Sendable {
        private enum State {
            case pending
            case resumed
            case cancelled
            case finished
        }

        private let lock = NSLock()
        private var state: State = .pending
        private var continuation: CheckedContinuation<Void, Error>?

        var isPending: Bool {
            lock.lock()
            defer { lock.unlock() }
            return state == .pending
        }

        func install(_ continuation: CheckedContinuation<Void, Error>) {
            lock.lock()
            switch state {
            case .pending:
                self.continuation = continuation
                lock.unlock()
            case .resumed:
                state = .finished
                lock.unlock()
                continuation.resume()
            case .cancelled, .finished:
                state = .finished
                lock.unlock()
                continuation.resume(throwing: CancellationError())
            }
        }

        func resume() {
            lock.lock()
            guard state == .pending else {
                lock.unlock()
                return
            }
            state = .resumed
            if let continuation {
                state = .finished
                self.continuation = nil
                lock.unlock()
                continuation.resume()
            } else {
                lock.unlock()
            }
        }

        func cancel() {
            lock.lock()
            guard state == .pending else {
                lock.unlock()
                return
            }
            state = .cancelled
            let continuation = self.continuation
            self.continuation = nil
            lock.unlock()
            continuation?.resume(throwing: CancellationError())
        }
    }

    private let lock = NSLock()
    private var waiters: [Waiter] = []
    private var durations: [Duration] = []

    func sleep(for duration: Duration) async throws {
        try Task.checkCancellation()
        let waiter = Waiter()
        register(waiter, duration: duration)
        try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { continuation in
                waiter.install(continuation)
            }
        } onCancel: {
            waiter.cancel()
        }
    }

    private func register(_ waiter: Waiter, duration: Duration) {
        lock.lock()
        durations.append(duration)
        waiters.append(waiter)
        lock.unlock()
    }

    var pendingCount: Int {
        lock.lock()
        defer { lock.unlock() }
        return waiters.filter(\.isPending).count
    }

    var recordedDurations: [Duration] {
        lock.lock()
        defer { lock.unlock() }
        return durations
    }

    func advance() {
        lock.lock()
        var waiter: Waiter?
        while !waiters.isEmpty {
            let candidate = waiters.removeFirst()
            if candidate.isPending {
                waiter = candidate
                break
            }
        }
        lock.unlock()
        waiter?.resume()
    }
}
