import Foundation
@testable import LimeAgent

enum StubOutcome: Sendable {
    case response(status: Int, headers: [String: String], body: Data)
    case failure(URLError)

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

    override func stopLoading() {}
}

private final class Registry: @unchecked Sendable {
    private let lock = NSLock()
    private var handlers: [String: @Sendable (URLRequest) -> StubOutcome] = [:]
    private var requests: [String: [URLRequest]] = [:]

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
    }

    func handler(id: String) -> (@Sendable (URLRequest) -> StubOutcome)? {
        lock.lock()
        defer { lock.unlock() }
        return handlers[id]
    }

    func record(id: String, request: URLRequest) {
        lock.lock()
        defer { lock.unlock() }
        requests[id, default: []].append(request)
    }

    func recordedRequests(id: String) -> [URLRequest] {
        lock.lock()
        defer { lock.unlock() }
        return requests[id] ?? []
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

    deinit {
        URLProtocolStub.unregister(id: id)
    }
}
