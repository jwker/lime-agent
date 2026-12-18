import Foundation
@testable import LimeAgent

enum StubOutcome: Sendable {
    case response(status: Int, headers: [String: String], body: Data)
    case failure(URLError)
    case pending

    static func json(_ body: String, status: Int = 200) -> StubOutcome {
        .response(
            status: status,
            headers: ["Content-Type": "application/json"],
            body: Data(body.utf8)
        )
    }

    static func text(_ body: String, status: Int) -> StubOutcome {
        .response(
            status: status,
            headers: ["Content-Type": "text/plain"],
            body: Data(body.utf8)
        )
    }
}

final class URLProtocolStub: URLProtocol {
    static let serverHeader = "X-Lime-Test-Server"

    private static let registry = Registry()

    static func register(id: String, handler: @escaping @Sendable (URLRequest) -> StubOutcome) {
        registry.register(id: id, handler: handler)
    }

    static func unregister(id: String) {
        registry.unregister(id: id)
    }

    static func recordedRequests(id: String) -> [URLRequest] {
        registry.recordedRequests(id: id)
    }

    static func waitForRequestCount(id: String, count: Int) async {
        await registry.waitForRequestCount(id: id, count: count)
    }

    static func waitForCancelledCount(id: String, count: Int) async {
        await registry.waitForCancelledCount(id: id, count: count)
    }

    override class func canInit(with request: URLRequest) -> Bool {
        request.value(forHTTPHeaderField: serverHeader) != nil
    }

    override class func canonicalRequest(for request: URLRequest) -> URLRequest {
        request
    }

    override func startLoading() {
        let id = request.value(forHTTPHeaderField: Self.serverHeader) ?? ""
        guard let handler = Self.registry.handler(id: id) else {
            client?.urlProtocol(self, didFailWithError: URLError(.cannotConnectToHost))
            return
        }
        Self.registry.record(id: id, request: request)
        let outcome = handler(request)
        switch outcome {
        case .failure(let error):
            client?.urlProtocol(self, didFailWithError: error)
        case .pending:
            break
        case .response(let status, let headers, let body):
            guard
                let url = request.url,
                let response = HTTPURLResponse(
                    url: url,
                    statusCode: status,
                    httpVersion: "HTTP/1.1",
                    headerFields: headers
                )
            else {
                client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
                return
            }
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            if !body.isEmpty {
                client?.urlProtocol(self, didLoad: body)
            }
            client?.urlProtocolDidFinishLoading(self)
        }
    }

    override func stopLoading() {
        let id = request.value(forHTTPHeaderField: Self.serverHeader) ?? ""
        Self.registry.recordCancellation(id: id)
    }
}

private final class Registry: @unchecked Sendable {
    private let lock = NSLock()
    private var handlers: [String: @Sendable (URLRequest) -> StubOutcome] = [:]
    private var requests: [String: [URLRequest]] = [:]
    private var cancellations: [String: Int] = [:]
    private var requestWaiters: [String: [(count: Int, continuation: CheckedContinuation<Void, Never>)]] = [:]
    private var cancellationWaiters: [String: [(count: Int, continuation: CheckedContinuation<Void, Never>)]] = [:]

    func register(id: String, handler: @escaping @Sendable (URLRequest) -> StubOutcome) {
        lock.lock()
        defer { lock.unlock() }
        handlers[id] = handler
    }

    func unregister(id: String) {
        lock.lock()
        defer { lock.unlock() }
        handlers[id] = nil
        requests[id] = nil
        cancellations[id] = nil
    }

    func handler(id: String) -> (@Sendable (URLRequest) -> StubOutcome)? {
        lock.lock()
        defer { lock.unlock() }
        return handlers[id]
    }

    func record(id: String, request: URLRequest) {
        var waitersToResume: [CheckedContinuation<Void, Never>] = []
        lock.lock()
        requests[id, default: []].append(request)
        let count = requests[id]?.count ?? 0
        if let waiters = requestWaiters[id] {
            var remaining: [(count: Int, continuation: CheckedContinuation<Void, Never>)] = []
            for waiter in waiters {
                if count >= waiter.count {
                    waitersToResume.append(waiter.continuation)
                } else {
                    remaining.append(waiter)
                }
            }
            requestWaiters[id] = remaining.isEmpty ? nil : remaining
        }
        lock.unlock()
        for continuation in waitersToResume {
            continuation.resume()
        }
    }

    func recordedRequests(id: String) -> [URLRequest] {
        lock.lock()
        defer { lock.unlock() }
        return requests[id] ?? []
    }

    func recordCancellation(id: String) {
        var waitersToResume: [CheckedContinuation<Void, Never>] = []
        lock.lock()
        cancellations[id, default: 0] += 1
        let count = cancellations[id] ?? 0
        if let waiters = cancellationWaiters[id] {
            var remaining: [(count: Int, continuation: CheckedContinuation<Void, Never>)] = []
            for waiter in waiters {
                if count >= waiter.count {
                    waitersToResume.append(waiter.continuation)
                } else {
                    remaining.append(waiter)
                }
            }
            cancellationWaiters[id] = remaining.isEmpty ? nil : remaining
        }
        lock.unlock()
        for continuation in waitersToResume {
            continuation.resume()
        }
    }

    func waitForRequestCount(id: String, count: Int) async {
        await withCheckedContinuation { continuation in
            lock.lock()
            if (requests[id]?.count ?? 0) >= count {
                lock.unlock()
                continuation.resume()
            } else {
                requestWaiters[id, default: []].append((count: count, continuation: continuation))
                lock.unlock()
            }
        }
    }

    func waitForCancelledCount(id: String, count: Int) async {
        await withCheckedContinuation { continuation in
            lock.lock()
            if (cancellations[id] ?? 0) >= count {
                lock.unlock()
                continuation.resume()
            } else {
                cancellationWaiters[id, default: []].append((count: count, continuation: continuation))
                lock.unlock()
            }
        }
    }
}

final class StubServer: @unchecked Sendable {
    let id = UUID().uuidString
    private let lock = NSLock()
    private var outcome: StubOutcome

    init(outcome: StubOutcome) {
        self.outcome = outcome
        URLProtocolStub.register(id: id) { [weak self] _ in
            guard let self else { return .failure(URLError(.unknown)) }
            self.lock.lock()
            defer { self.lock.unlock() }
            return self.outcome
        }
    }

    convenience init(json: String, status: Int = 200) {
        self.init(outcome: .json(json, status: status))
    }

    func setOutcome(_ newOutcome: StubOutcome) {
        lock.lock()
        defer { lock.unlock() }
        outcome = newOutcome
    }

    func makeSession() -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpAdditionalHeaders = [URLProtocolStub.serverHeader: id]
        configuration.protocolClasses = [URLProtocolStub.self]
        return URLSession(configuration: configuration)
    }

    var requests: [URLRequest] {
        URLProtocolStub.recordedRequests(id: id)
    }

    func waitForRequestCount(_ count: Int) async {
        await URLProtocolStub.waitForRequestCount(id: id, count: count)
    }

    func waitForCancelledCount(_ count: Int) async {
        await URLProtocolStub.waitForCancelledCount(id: id, count: count)
    }

    deinit {
        URLProtocolStub.unregister(id: id)
    }
}
