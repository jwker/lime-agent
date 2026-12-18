import Foundation
@testable import LimeAgent

enum StubOutcome: Sendable {
    case response(status: Int, headers: [String: String], body: Data)
    case failure(URLError)
    case pending
    case stream(StubStream)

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

final class StubStream: @unchecked Sendable {
    private enum Event {
        case data(Data)
        case finish
        case fail(URLError)
    }

    private let lock = NSLock()
    private let deliveryQueue = DispatchQueue(label: "LimeAgentTests.StubStream.delivery")
    private weak var owner: URLProtocol?
    private var events: [Event] = []
    private var isDelivering = false
    private var closed = false

    func send(_ text: String) {
        enqueue(.data(Data(text.utf8)))
    }

    func send(_ data: Data) {
        enqueue(.data(data))
    }

    func finish() {
        enqueue(.finish)
    }

    func fail(_ error: URLError) {
        enqueue(.fail(error))
    }

    func cancel() {
        lock.lock()
        closed = true
        events.removeAll()
        lock.unlock()
    }

    fileprivate func attach(_ owner: URLProtocol) {
        lock.lock()
        self.owner = owner
        lock.unlock()
        scheduleDelivery()
    }

    private func enqueue(_ event: Event) {
        lock.lock()
        guard !closed else {
            lock.unlock()
            return
        }
        events.append(event)
        lock.unlock()
        scheduleDelivery()
    }

    private func scheduleDelivery() {
        lock.lock()
        guard !isDelivering, owner != nil, !events.isEmpty else {
            lock.unlock()
            return
        }
        isDelivering = true
        lock.unlock()
        deliveryQueue.async { [weak self] in
            self?.deliverLoop()
        }
    }

    private func deliverLoop() {
        while true {
            let next: (URLProtocol, Event)?
            lock.lock()
            if closed {
                events.removeAll()
                isDelivering = false
                lock.unlock()
                return
            }
            guard let owner, !events.isEmpty else {
                isDelivering = false
                lock.unlock()
                return
            }
            let event = events.removeFirst()
            if case .finish = event {
                closed = true
            } else if case .fail = event {
                closed = true
            }
            next = (owner, event)
            lock.unlock()

            guard let (owner, event) = next else { continue }
            switch event {
            case .data(let data):
                owner.client?.urlProtocol(owner, didLoad: data)
            case .finish:
                owner.client?.urlProtocolDidFinishLoading(owner)
            case .fail(let error):
                owner.client?.urlProtocol(owner, didFailWithError: error)
            }
        }
    }
}

final class URLProtocolStub: URLProtocol {
    static let serverHeader = "X-Lime-Test-Server"

    private static let registry = Registry()
    private var stream: StubStream?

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
        case .stream(let stream):
            guard
                let url = request.url,
                let response = HTTPURLResponse(
                    url: url,
                    statusCode: 200,
                    httpVersion: "HTTP/1.1",
                    headerFields: ["Content-Type": "text/event-stream"]
                )
            else {
                client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
                return
            }
            self.stream = stream
            client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
            stream.attach(self)
        }
    }

    override func stopLoading() {
        let id = request.value(forHTTPHeaderField: Self.serverHeader) ?? ""
        stream?.cancel()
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
    private var responder: (@Sendable (URLRequest) -> StubOutcome)?

    init(outcome: StubOutcome) {
        self.outcome = outcome
        URLProtocolStub.register(id: id) { [weak self] request in
            self?.currentOutcome(for: request) ?? .failure(URLError(.unknown))
        }
    }

    convenience init(json: String, status: Int = 200) {
        self.init(outcome: .json(json, status: status))
    }

    convenience init(responder: @escaping @Sendable (URLRequest) -> StubOutcome) {
        self.init(outcome: .pending)
        setResponder(responder)
    }

    private func currentOutcome(for request: URLRequest) -> StubOutcome {
        lock.lock()
        if let responder {
            lock.unlock()
            return responder(request)
        }
        let current = outcome
        lock.unlock()
        return current
    }

    func setOutcome(_ newOutcome: StubOutcome) {
        lock.lock()
        defer { lock.unlock() }
        outcome = newOutcome
        responder = nil
    }

    func setResponder(_ newResponder: @escaping @Sendable (URLRequest) -> StubOutcome) {
        lock.lock()
        defer { lock.unlock() }
        responder = newResponder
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
