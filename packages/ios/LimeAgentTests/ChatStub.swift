import Foundation

final class LockedBox<Value>: @unchecked Sendable {
    private let lock = NSLock()
    private var value: Value

    init(_ value: Value) {
        self.value = value
    }

    func withLock<Result>(_ body: (inout Value) -> Result) -> Result {
        lock.lock()
        defer { lock.unlock() }
        return body(&value)
    }
}

final class ChatStub: @unchecked Sendable {
    enum MessageReply {
        case stream(StubStream)
        case outcome(StubOutcome)
    }

    let server: StubServer
    let agentId: String
    private let replies: LockedBox<[MessageReply]>
    private let cancelResponse: LockedBox<StubOutcome>
    private let historyResponse: LockedBox<String>
    private let historyResponses: LockedBox<[StubOutcome]>
    private let sessionsResponse: LockedBox<String>
    private let agentSessionsResponse: LockedBox<String>
    private let agentSessionsOutcomes: LockedBox<[StubOutcome]>

    init(agentId: String = "coder") {
        self.agentId = agentId
        let replies = LockedBox<[MessageReply]>([])
        let cancelResponse = LockedBox<StubOutcome>(.json(#"{"cancelled":true}"#))
        let historyResponse = LockedBox<String>(#"{"items":[],"running":false}"#)
        let historyResponses = LockedBox<[StubOutcome]>([])
        let sessionsResponse = LockedBox<String>(#"{"sessions":[]}"#)
        let agentSessionsResponse = LockedBox<String>(#"{"sessions":[]}"#)
        let agentSessionsOutcomes = LockedBox<[StubOutcome]>([])

        let server = StubServer(responder: { request in
            let method = request.httpMethod ?? "GET"
            let path = request.url?.path ?? ""
            if method == "POST", path == "/api/agents/\(agentId)/chat/messages" {
                return replies.withLock { list -> StubOutcome in
                    guard !list.isEmpty else {
                        return .failure(URLError(.cannotConnectToHost))
                    }
                    switch list.removeFirst() {
                    case .stream(let stream):
                        return .stream(stream)
                    case .outcome(let outcome):
                        return outcome
                    }
                }
            }
            if method == "POST", path.hasSuffix("/cancel") {
                return cancelResponse.withLock { $0 }
            }
            if method == "GET", path == "/api/chat/sessions" {
                let body = sessionsResponse.withLock { $0 }
                return .json(body)
            }
            if method == "GET", path == "/api/agents/\(agentId)/chat/sessions" {
                let queued = agentSessionsOutcomes.withLock { queue -> StubOutcome? in
                    guard !queue.isEmpty else { return nil }
                    return queue.removeFirst()
                }
                if let queued {
                    return queued
                }
                let body = agentSessionsResponse.withLock { $0 }
                return .json(body)
            }
            if method == "GET", path.hasSuffix("/messages") {
                let queued = historyResponses.withLock { queue -> StubOutcome? in
                    guard !queue.isEmpty else { return nil }
                    return queue.removeFirst()
                }
                if let queued {
                    return queued
                }
                let body = historyResponse.withLock { $0 }
                return .json(body)
            }
            return .failure(URLError(.badServerResponse))
        })

        self.server = server
        self.replies = replies
        self.cancelResponse = cancelResponse
        self.historyResponse = historyResponse
        self.historyResponses = historyResponses
        self.sessionsResponse = sessionsResponse
        self.agentSessionsResponse = agentSessionsResponse
        self.agentSessionsOutcomes = agentSessionsOutcomes
    }

    func enqueueStream() -> StubStream {
        let stream = StubStream()
        replies.withLock { $0.append(.stream(stream)) }
        return stream
    }

    func enqueueOutcome(_ outcome: StubOutcome) {
        replies.withLock { $0.append(.outcome(outcome)) }
    }

    func setCancelResponse(_ outcome: StubOutcome) {
        cancelResponse.withLock { $0 = outcome }
    }

    func setHistoryResponse(_ body: String) {
        historyResponse.withLock { $0 = body }
    }

    func enqueueHistory(_ outcome: StubOutcome) {
        historyResponses.withLock { $0.append(outcome) }
    }

    func enqueueHistory(_ body: String) {
        enqueueHistory(.json(body))
    }

    func setAgentSessionsResponse(_ body: String) {
        agentSessionsResponse.withLock { $0 = body }
    }

    func enqueueAgentSessions(_ outcome: StubOutcome) {
        agentSessionsOutcomes.withLock { $0.append(outcome) }
    }

    var messageRequests: [URLRequest] {
        server.requests.filter {
            $0.httpMethod == "POST" && $0.url?.path == "/api/agents/\(agentId)/chat/messages"
        }
    }

    var cancelRequests: [URLRequest] {
        server.requests.filter {
            $0.httpMethod == "POST" && ($0.url?.path.hasSuffix("/cancel") ?? false)
        }
    }

    var sessionRequests: [URLRequest] {
        server.requests.filter {
            $0.httpMethod == "GET" && $0.url?.path == "/api/chat/sessions"
        }
    }

    var agentSessionRequests: [URLRequest] {
        server.requests.filter {
            $0.httpMethod == "GET" && $0.url?.path == "/api/agents/\(agentId)/chat/sessions"
        }
    }

    var historyRequests: [URLRequest] {
        server.requests.filter {
            $0.httpMethod == "GET" && ($0.url?.path.hasSuffix("/messages") ?? false)
        }
    }
}
