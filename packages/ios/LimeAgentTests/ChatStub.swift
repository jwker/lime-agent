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
    private let defaultsResponse: LockedBox<String>
    private let defaultsOutcomes: LockedBox<[StubOutcome]>
    private let modelsResponse: LockedBox<String>
    private let modelsOutcomes: LockedBox<[StubOutcome]>
    private let modelUpdateResponse: LockedBox<StubOutcome>
    private let modelUpdateOutcomes: LockedBox<[StubOutcome]>

    init(agentId: String = "coder") {
        self.agentId = agentId
        let replies = LockedBox<[MessageReply]>([])
        let cancelResponse = LockedBox<StubOutcome>(.json(#"{"cancelled":true}"#))
        let historyResponse = LockedBox<String>(#"{"items":[],"running":false}"#)
        let historyResponses = LockedBox<[StubOutcome]>([])
        let sessionsResponse = LockedBox<String>(#"{"sessions":[]}"#)
        let agentSessionsResponse = LockedBox<String>(#"{"sessions":[]}"#)
        let agentSessionsOutcomes = LockedBox<[StubOutcome]>([])
        let defaultsResponse = LockedBox<String>(#"{}"#)
        let defaultsOutcomes = LockedBox<[StubOutcome]>([])
        let modelsResponse = LockedBox<String>(#"{"ok":true,"output":""}"#)
        let modelsOutcomes = LockedBox<[StubOutcome]>([])
        let modelUpdateResponse = LockedBox<StubOutcome>(.json(
            #"{"error":{"code":"MODEL_UPDATE_NOT_STUBBED","message":"未配置模型更新响应。"}}"#,
            status: 500
        ))
        let modelUpdateOutcomes = LockedBox<[StubOutcome]>([])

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
            if method == "GET", path == "/api/agents/direct-model/chat/defaults" {
                let queued = defaultsOutcomes.withLock { queue -> StubOutcome? in
                    guard !queue.isEmpty else { return nil }
                    return queue.removeFirst()
                }
                if let queued {
                    return queued
                }
                let body = defaultsResponse.withLock { $0 }
                return .json(body)
            }
            if method == "GET", path == "/api/models" {
                let queued = modelsOutcomes.withLock { queue -> StubOutcome? in
                    guard !queue.isEmpty else { return nil }
                    return queue.removeFirst()
                }
                if let queued {
                    return queued
                }
                let body = modelsResponse.withLock { $0 }
                return .json(body)
            }
            if method == "PUT",
               path.hasPrefix("/api/agents/direct-model/chat/sessions/"),
               path.hasSuffix("/model") {
                let queued = modelUpdateOutcomes.withLock { queue -> StubOutcome? in
                    guard !queue.isEmpty else { return nil }
                    return queue.removeFirst()
                }
                if let queued {
                    return queued
                }
                return modelUpdateResponse.withLock { $0 }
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
        self.defaultsResponse = defaultsResponse
        self.defaultsOutcomes = defaultsOutcomes
        self.modelsResponse = modelsResponse
        self.modelsOutcomes = modelsOutcomes
        self.modelUpdateResponse = modelUpdateResponse
        self.modelUpdateOutcomes = modelUpdateOutcomes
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

    func setDefaultsResponse(_ body: String) {
        defaultsResponse.withLock { $0 = body }
    }

    func enqueueDefaults(_ outcome: StubOutcome) {
        defaultsOutcomes.withLock { $0.append(outcome) }
    }

    func setModelsResponse(_ body: String) {
        modelsResponse.withLock { $0 = body }
    }

    func enqueueModels(_ outcome: StubOutcome) {
        modelsOutcomes.withLock { $0.append(outcome) }
    }

    func setModelUpdateResponse(_ outcome: StubOutcome) {
        modelUpdateResponse.withLock { $0 = outcome }
    }

    func enqueueModelUpdate(_ outcome: StubOutcome) {
        modelUpdateOutcomes.withLock { $0.append(outcome) }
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

    var defaultsRequests: [URLRequest] {
        server.requests.filter {
            $0.httpMethod == "GET"
                && $0.url?.path == "/api/agents/direct-model/chat/defaults"
        }
    }

    var modelListRequests: [URLRequest] {
        server.requests.filter {
            $0.httpMethod == "GET" && $0.url?.path == "/api/models"
        }
    }

    var modelUpdateRequests: [URLRequest] {
        server.requests.filter {
            $0.httpMethod == "PUT"
                && ($0.url?.path.hasPrefix("/api/agents/direct-model/chat/sessions/") ?? false)
                && ($0.url?.path.hasSuffix("/model") ?? false)
        }
    }
}
