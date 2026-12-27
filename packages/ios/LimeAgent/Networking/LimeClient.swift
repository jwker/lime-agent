import Foundation

struct LimeClient: Sendable {
    let baseURL: URL
    let token: String
    let session: URLSession
    private let onUnauthorized: (@Sendable () async -> Void)?

    init(
        baseURL: URL,
        token: String,
        session: URLSession = .shared,
        onUnauthorized: (@Sendable () async -> Void)? = nil
    ) {
        self.baseURL = baseURL
        self.token = token
        self.session = session
        self.onUnauthorized = onUnauthorized
    }

    func verify() async throws {
        let data = try await getData(path: "api/auth/verify")
        guard
            let decoded = try? JSONDecoder().decode(VerifyResponse.self, from: data),
            decoded.ok
        else {
            throw LimeError.invalidResponse
        }
    }

    func fetchChatSessions() async throws -> [ChatSessionSummary] {
        let data = try await getData(path: "api/chat/sessions")
        return try Self.decodeChatSessions(from: data)
    }

    func fetchChatSessions(
        agentId: String,
        fallbackAgent: AgentTarget? = nil
    ) async throws -> [ChatSessionSummary] {
        let data = try await getData(path: "api/agents/\(agentId)/chat/sessions")
        do {
            let response = try JSONDecoder().decode(AgentChatSessionsResponse.self, from: data)
            return response.sessions.map { session in
                ChatSessionSummary(
                    id: session.id,
                    name: session.name,
                    createdAt: session.createdAt,
                    running: session.running,
                    agent: session.agent
                        ?? fallbackAgent
                        ?? AgentTarget(id: agentId, name: agentId),
                    nameSource: session.nameSource ?? .default
                )
            }
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func fetchDirectModelDefaults() async throws -> DirectModelDefaultsResponse {
        let data = try await getData(path: "\(Self.directModelAgentPath)/chat/defaults")
        do {
            return try JSONDecoder().decode(DirectModelDefaultsResponse.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func updateDirectSessionModel(
        sessionId: String,
        model: String
    ) async throws -> DirectModelUpdateResponse {
        let body: Data
        do {
            body = try JSONEncoder().encode(UpdateDirectModelBody(model: model))
        } catch {
            throw LimeError.invalidResponse
        }
        let data = try await sendData(
            method: "PUT",
            path: "\(Self.directModelAgentPath)/chat/sessions/\(Self.encodeURIComponent(sessionId))/model",
            body: body
        )
        do {
            return try JSONDecoder().decode(DirectModelUpdateResponse.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    private static var directModelAgentPath: String {
        "api/agents/\(BuiltInAgentFeature.directModel.rawValue)"
    }

    func renameChatSession(
        agentId: String,
        sessionId: String,
        name: String?
    ) async throws -> ChatSessionSummary {
        let body: Data
        do {
            body = try JSONEncoder().encode(RenameChatSessionBody(name: name))
        } catch {
            throw LimeError.invalidResponse
        }
        let data = try await sendData(
            method: "PATCH",
            path: "api/agents/\(agentId)/chat/sessions/\(sessionId)",
            body: body
        )
        do {
            let session = try JSONDecoder().decode(RenameChatSessionResponse.self, from: data).session
            return ChatSessionSummary(
                id: session.id,
                name: session.name,
                createdAt: session.createdAt,
                running: session.running,
                agent: AgentTarget(id: agentId, name: agentId),
                nameSource: session.nameSource
            )
        } catch {
            throw LimeError.invalidResponse
        }
    }

    private struct AgentChatSessionsResponse: Decodable {
        struct Session: Decodable {
            let id: String
            let name: String
            let createdAt: String
            let running: Bool
            let agent: AgentTarget?
            let nameSource: SessionNameSource?
        }

        let sessions: [Session]
    }

    private struct RenameChatSessionResponse: Decodable {
        struct Session: Decodable {
            let id: String
            let name: String
            let nameSource: SessionNameSource
            let createdAt: String
            let running: Bool
        }

        let session: Session
    }

    private static func decodeChatSessions(from data: Data) throws -> [ChatSessionSummary] {
        do {
            return try JSONDecoder().decode(ChatSessionsResponse.self, from: data).sessions
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func fetchAgents() async throws -> [AgentSummary] {
        let data = try await getData(path: "api/agents")
        do {
            return try JSONDecoder().decode(AgentListResponse.self, from: data).agents
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func fetchAgentDetail(id: String) async throws -> AgentDetail {
        let data = try await getData(path: "api/agents/\(id)")
        return try Self.decodeAgentDetail(from: data)
    }

    func fetchWorkspaceTree(agentId: String, path: String = "") async throws -> WorkspaceTreeResponse {
        let queryItems = path.isEmpty ? [] : [URLQueryItem(name: "path", value: path)]
        let data = try await getData(
            path: workspacePath(agentId: agentId, endpoint: "tree"),
            queryItems: queryItems,
            percentEncodePath: true
        )
        do {
            return try JSONDecoder().decode(WorkspaceTreeResponse.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func fetchWorkspaceFile(agentId: String, path: String) async throws -> WorkspaceFileMetadata {
        let data = try await getData(
            path: workspacePath(agentId: agentId, endpoint: "file"),
            queryItems: [URLQueryItem(name: "path", value: path)],
            percentEncodePath: true
        )
        do {
            return try JSONDecoder().decode(WorkspaceFileMetadata.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func fetchPreviewTicket(agentId: String) async throws -> PreviewTicketResponse {
        var request = URLRequest(
            url: makeURL(
                percentEncodedPath: workspacePath(agentId: agentId, endpoint: "preview-ticket"),
                queryItems: []
            )
        )
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        let (data, response) = try await performData(request, triggersLogout: true)
        let decoded: PreviewTicketResponse
        do {
            decoded = try JSONDecoder().decode(PreviewTicketResponse.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
        try storePreviewCookie(
            from: response,
            agentId: agentId,
            expiresAt: decoded.expiresAt
        )
        return decoded
    }

    func fetchWorkspacePreviewImage(previewUrl: String) async throws -> Data {
        guard let url = resolveWorkspacePreviewURL(previewUrl) else {
            throw LimeError.invalidResponse
        }
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        if let cookieHeader = previewCookieHeader(for: url) {
            request.setValue(cookieHeader, forHTTPHeaderField: "Cookie")
        }
        let (data, _) = try await performData(request, triggersLogout: false)
        return data
    }

    func fetchMeta() async throws -> AgentMeta {
        let data = try await getData(path: "api/meta")
        do {
            return try JSONDecoder().decode(AgentMeta.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func listModels(keyword: String) async throws -> ModelListResult {
        let data = try await getData(
            path: "api/models",
            queryItems: [URLQueryItem(name: "keyword", value: keyword)]
        )
        do {
            return try JSONDecoder().decode(ModelListResult.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func createAgent(_ input: AgentCreateInput) async throws -> AgentDetail {
        let body: Data
        do {
            body = try JSONEncoder().encode(input)
        } catch {
            throw LimeError.invalidResponse
        }
        let data = try await postData(path: "api/agents", body: body)
        return try Self.decodeAgentDetail(from: data)
    }

    func updateAgent(id: String, _ input: AgentUpdateInput) async throws -> AgentUpdateResponse {
        let body: Data
        do {
            body = try JSONEncoder().encode(input)
        } catch {
            throw LimeError.invalidResponse
        }
        let data = try await sendData(method: "PATCH", path: "api/agents/\(id)", body: body)
        do {
            return try JSONDecoder().decode(AgentUpdateResponse.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func syncAgent(id: String) async throws -> AgentDetail {
        let data = try await postData(path: "api/agents/\(id)/sync")
        return try Self.decodeAgentDetail(from: data)
    }

    func copyAgent(id: String, targetId: String, name: String?) async throws -> AgentDetail {
        let body: Data
        do {
            body = try JSONEncoder().encode(
                CopyAgentBody(targetId: targetId, name: name)
            )
        } catch {
            throw LimeError.invalidResponse
        }
        let data = try await postData(path: "api/agents/\(id)/copy", body: body)
        return try Self.decodeAgentDetail(from: data)
    }

    func archiveAgent(id: String) async throws {
        var request = URLRequest(url: makeURL(path: "api/agents/\(id)"))
        request.httpMethod = "DELETE"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        _ = try await perform(request)
    }

    func deleteChatSession(agentId: String, sessionId: String) async throws {
        _ = try await sendData(
            method: "DELETE",
            path: "api/agents/\(Self.encodeURIComponent(agentId))/chat/sessions/\(Self.encodeURIComponent(sessionId))"
        )
    }

    func fetchChatTrash() async throws -> [ChatTrashItem] {
        let data = try await getData(path: "api/chat/trash")
        do {
            return try JSONDecoder().decode(ChatTrashResponse.self, from: data).items
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func restoreChatSession(agentId: String, sessionId: String) async throws {
        _ = try await postData(
            path: "api/chat/trash/\(Self.encodeURIComponent(agentId))/\(Self.encodeURIComponent(sessionId))/restore"
        )
    }

    func deleteTrashItem(agentId: String, sessionId: String) async throws {
        _ = try await sendData(
            method: "DELETE",
            path: "api/chat/trash/\(Self.encodeURIComponent(agentId))/\(Self.encodeURIComponent(sessionId))"
        )
    }

    func clearChatTrash() async throws {
        _ = try await sendData(method: "DELETE", path: "api/chat/trash")
    }

    private static func decodeAgentDetail(from data: Data) throws -> AgentDetail {
        do {
            return try JSONDecoder().decode(AgentDetailResponse.self, from: data).agent
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func fetchChatHistory(
        agentId: String,
        sessionId: String,
        before: String?,
        limit: Int
    ) async throws -> ChatHistoryResponse {
        var queryItems = [URLQueryItem(name: "limit", value: String(limit))]
        if let before {
            queryItems.append(URLQueryItem(name: "before", value: before))
        }
        let data = try await getData(
            path: "api/agents/\(agentId)/chat/sessions/\(sessionId)/messages",
            queryItems: queryItems
        )
        do {
            return try JSONDecoder().decode(ChatHistoryResponse.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func cancelTurn(agentId: String, sessionId: String) async throws -> Bool {
        let data = try await postData(
            path: "api/agents/\(agentId)/chat/sessions/\(sessionId)/cancel"
        )
        do {
            return try JSONDecoder().decode(CancelTurnResponse.self, from: data).cancelled
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func fetchChatTree(
        agentId: String,
        sessionId: String,
        showProcess: Bool
    ) async throws -> ChatTreeResponse {
        let data = try await getData(
            path: "api/agents/\(agentId)/chat/sessions/\(sessionId)/tree",
            queryItems: showProcess
                ? [URLQueryItem(name: "process", value: "1")]
                : []
        )
        do {
            return try JSONDecoder().decode(ChatTreeResponse.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func navigateChatTree(
        agentId: String,
        sessionId: String,
        entryId: String,
        summarize: Bool
    ) async throws -> NavigateChatTreeResponse {
        let body: Data
        do {
            body = try JSONEncoder().encode(
                NavigateChatTreeNodeBody(entryId: entryId, summarize: summarize)
            )
        } catch {
            throw LimeError.invalidResponse
        }
        let data = try await postData(
            path: "api/agents/\(agentId)/chat/sessions/\(sessionId)/tree/navigate",
            body: body
        )
        do {
            return try JSONDecoder().decode(NavigateChatTreeResponse.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func forkChatSession(
        agentId: String,
        sessionId: String,
        entryId: String
    ) async throws -> ForkChatSessionResponse {
        let body: Data
        do {
            body = try JSONEncoder().encode(ForkChatSessionBody(entryId: entryId))
        } catch {
            throw LimeError.invalidResponse
        }
        let data = try await postData(
            path: "api/agents/\(agentId)/chat/sessions/\(sessionId)/fork",
            body: body
        )
        do {
            return try JSONDecoder().decode(ForkChatSessionResponse.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func cloneChatSession(
        agentId: String,
        sessionId: String
    ) async throws -> CloneChatSessionResponse {
        let data = try await postData(
            path: "api/agents/\(agentId)/chat/sessions/\(sessionId)/clone"
        )
        do {
            return try JSONDecoder().decode(CloneChatSessionResponse.self, from: data)
        } catch {
            throw LimeError.invalidResponse
        }
    }

    func streamChatMessage(
        agentId: String,
        sessionId: String?,
        message: String,
        model: String? = nil,
        parentSessionId: String? = nil,
        sessionName: String? = nil,
        onEvent: @escaping @MainActor @Sendable (ChatEvent) -> Bool
    ) async throws -> Bool {
        var request = URLRequest(url: makeURL(path: "api/agents/\(agentId)/chat/messages"))
        request.httpMethod = "POST"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        do {
            request.httpBody = try JSONEncoder().encode(
                SendChatMessageBody(
                    sessionId: sessionId,
                    message: message,
                    model: model,
                    parentSessionId: parentSessionId,
                    sessionName: sessionName
                )
            )
        } catch {
            throw LimeError.invalidResponse
        }

        let bytes: URLSession.AsyncBytes
        let response: URLResponse
        do {
            (bytes, response) = try await session.bytes(for: request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError {
            if error.code == .cancelled {
                throw CancellationError()
            }
            throw LimeError.network
        } catch {
            throw LimeError.network
        }

        guard let httpResponse = response as? HTTPURLResponse else {
            throw LimeError.invalidResponse
        }
        guard (200..<300).contains(httpResponse.statusCode) else {
            var data = Data()
            do {
                for try await byte in bytes {
                    data.append(byte)
                }
            } catch {
                // 错误响应体读取失败时仍按状态码映射。
            }
            throw await makeError(for: httpResponse, data: data, triggersLogout: true)
        }

        var parser = SseParser()
        var lineBuffer = SseLineBuffer()
        var sawTurnEnd = false

        func process(_ lines: [String]) async throws -> Bool {
            for line in lines {
                for event in try parser.push(line) {
                    if await onEvent(event) {
                        return true
                    }
                }
            }
            return false
        }

        do {
            for try await byte in bytes {
                if try await process(lineBuffer.consume(byte)) {
                    sawTurnEnd = true
                    break
                }
            }
            if !sawTurnEnd {
                if try await process(lineBuffer.finish()) {
                    sawTurnEnd = true
                }
            }
            if !sawTurnEnd {
                for event in try parser.finish() {
                    if await onEvent(event) {
                        sawTurnEnd = true
                        break
                    }
                }
            }
        } catch is CancellationError {
            throw CancellationError()
        } catch is SseParserError {
            throw LimeError.invalidResponse
        } catch let error as URLError {
            if error.code == .cancelled {
                throw CancellationError()
            }
            throw LimeError.network
        } catch {
            throw LimeError.network
        }

        return sawTurnEnd
    }

    private func getData(
        path: String,
        queryItems: [URLQueryItem] = [],
        percentEncodePath: Bool = false
    ) async throws -> Data {
        let url: URL
        if percentEncodePath {
            url = makeURL(percentEncodedPath: path, queryItems: queryItems)
        } else {
            url = makeURL(path: path, queryItems: queryItems)
        }
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return try await perform(request)
    }

    private func postData(path: String, body: Data? = nil) async throws -> Data {
        try await sendData(method: "POST", path: path, body: body)
    }

    private func sendData(method: String, path: String, body: Data? = nil) async throws -> Data {
        var request = URLRequest(url: makeURL(path: path))
        request.httpMethod = method
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        if let body {
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = body
        }
        return try await perform(request)
    }

    private var normalizedBaseAddress: String {
        var base = baseURL.absoluteString
        while base.hasSuffix("/") {
            base.removeLast()
        }
        return base
    }

    private func makeURL(
        percentEncodedPath: String,
        queryItems: [URLQueryItem]
    ) -> URL {
        var value = "\(normalizedBaseAddress)/\(percentEncodedPath)"
        if !queryItems.isEmpty {
            let query = queryItems
                .map { item in
                    let name = Self.encodeURIComponent(item.name)
                    let itemValue = Self.encodeURIComponent(item.value ?? "")
                    return "\(name)=\(itemValue)"
                }
                .joined(separator: "&")
            value += "?\(query)"
        }
        return URL(string: value) ?? baseURL
    }

    private func makeURL(path: String, queryItems: [URLQueryItem] = []) -> URL {
        let base = baseURL.appending(path: path)
        guard !queryItems.isEmpty else { return base }
        var components = URLComponents(url: base, resolvingAgainstBaseURL: false)
        components?.percentEncodedQuery = queryItems
            .map(Self.percentEncodedQueryItem)
            .joined(separator: "&")
        return components?.url ?? base
    }

    private static func percentEncodedQueryItem(_ item: URLQueryItem) -> String {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "+&=/")
        let name = item.name.addingPercentEncoding(withAllowedCharacters: allowed) ?? item.name
        let value = (item.value ?? "").addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
        return "\(name)=\(value)"
    }

    private static let uriComponentAllowed = CharacterSet(
        charactersIn: "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_.!~*'()"
    )

    static func encodeURIComponent(_ value: String) -> String {
        value.addingPercentEncoding(withAllowedCharacters: uriComponentAllowed) ?? value
    }

    private func workspacePath(agentId: String, endpoint: String) -> String {
        "api/agents/\(Self.encodeURIComponent(agentId))/workspace/\(endpoint)"
    }

    func resolveWorkspacePreviewURL(_ previewUrl: String) -> URL? {
        if let url = URL(string: previewUrl), url.scheme != nil {
            return url
        }
        if previewUrl.hasPrefix("/") {
            return URL(string: normalizedBaseAddress + previewUrl)
        }
        return URL(string: previewUrl, relativeTo: baseURL)?.absoluteURL
    }

    func workspacePreviewCookie(for url: URL) -> HTTPCookie? {
        matchingPreviewCookies(for: url).first
    }

    private func previewCookieHeader(for url: URL) -> String? {
        let matching = matchingPreviewCookies(for: url)
        guard !matching.isEmpty else { return nil }
        return matching
            .map { "\($0.name)=\($0.value)" }
            .joined(separator: "; ")
    }

    private func matchingPreviewCookies(for url: URL) -> [HTTPCookie] {
        guard let host = url.host else { return [] }
        let storage = cookieStorage
        let path = url.path
        return (storage.cookies ?? []).filter { cookie in
            cookie.name == "lime_preview"
                && cookie.domain == host
                && (cookie.path.isEmpty || path.hasPrefix(cookie.path))
        }
    }

    private var cookieStorage: HTTPCookieStorage {
        session.configuration.httpCookieStorage ?? .shared
    }

    private func storePreviewCookie(
        from response: HTTPURLResponse,
        agentId: String,
        expiresAt: String
    ) throws {
        guard
            let host = baseURL.host,
            !host.isEmpty,
            let setCookie = Self.headerValue(named: "Set-Cookie", in: response),
            let parsed = Self.parseSetCookie(setCookie),
            parsed.name == "lime_preview",
            !parsed.value.isEmpty
        else {
            throw LimeError.invalidResponse
        }

        let path = "/api/agents/\(Self.encodeURIComponent(agentId))/workspace/preview/"
        let expiry = Self.cookieExpiry(attributes: parsed.attributes, expiresAt: expiresAt)
        var properties: [HTTPCookiePropertyKey: Any] = [
            .name: parsed.name,
            .value: parsed.value,
            .domain: host,
            .path: path,
            .expires: expiry,
            HTTPCookiePropertyKey("HttpOnly"): "TRUE",
        ]
        if let sameSite = parsed.attributes["samesite"]?.lowercased(),
           ["strict", "lax", "none"].contains(sameSite) {
            properties[.sameSitePolicy] = sameSite
        }
        if parsed.attributes["secure"] != nil || baseURL.scheme?.lowercased() == "https" {
            properties[.secure] = "TRUE"
        }
        guard let cookie = HTTPCookie(properties: properties) else {
            throw LimeError.invalidResponse
        }

        let storage = cookieStorage
        for existing in storage.cookies ?? []
        where existing.name == "lime_preview"
            && existing.domain == host
            && existing.path == path {
            storage.deleteCookie(existing)
        }
        storage.setCookie(cookie)
    }

    private static func headerValue(named name: String, in response: HTTPURLResponse) -> String? {
        for (key, value) in response.allHeaderFields {
            guard
                let key = key as? String,
                key.caseInsensitiveCompare(name) == .orderedSame,
                let string = value as? String
            else {
                continue
            }
            return string
        }
        return nil
    }

    private static func parseSetCookie(
        _ header: String
    ) -> (name: String, value: String, attributes: [String: String])? {
        let parts = header.split(separator: ";").map {
            $0.trimmingCharacters(in: .whitespacesAndNewlines)
        }
        guard let first = parts.first, let separator = first.firstIndex(of: "=") else {
            return nil
        }
        let name = String(first[..<separator]).trimmingCharacters(in: .whitespaces)
        let value = String(first[first.index(after: separator)...]).trimmingCharacters(in: .whitespaces)
        var attributes: [String: String] = [:]
        for part in parts.dropFirst() {
            if let separator = part.firstIndex(of: "=") {
                let key = String(part[..<separator]).trimmingCharacters(in: .whitespaces).lowercased()
                let attributeValue = String(part[part.index(after: separator)...])
                    .trimmingCharacters(in: .whitespaces)
                attributes[key] = attributeValue
            } else {
                attributes[part.lowercased()] = ""
            }
        }
        return (name, value, attributes)
    }

    private static func cookieExpiry(attributes: [String: String], expiresAt: String) -> Date {
        if let maxAge = attributes["max-age"].flatMap(TimeInterval.init) {
            return Date().addingTimeInterval(maxAge)
        }
        if let parsed = Timestamp.parse(expiresAt) {
            return parsed
        }
        return Date().addingTimeInterval(30 * 60)
    }

    private func perform(_ request: URLRequest) async throws -> Data {
        let (data, _) = try await performData(request, triggersLogout: true)
        return data
    }

    private func performData(
        _ request: URLRequest,
        triggersLogout: Bool
    ) async throws -> (Data, HTTPURLResponse) {
        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: request)
        } catch is CancellationError {
            throw CancellationError()
        } catch let error as URLError {
            if error.code == .cancelled {
                throw CancellationError()
            }
            throw LimeError.network
        } catch {
            throw LimeError.network
        }

        guard let httpResponse = response as? HTTPURLResponse else {
            throw LimeError.invalidResponse
        }

        guard (200..<300).contains(httpResponse.statusCode) else {
            throw await makeError(
                for: httpResponse,
                data: data,
                triggersLogout: triggersLogout
            )
        }

        return (data, httpResponse)
    }

    private func makeError(
        for httpResponse: HTTPURLResponse,
        data: Data,
        triggersLogout: Bool
    ) async -> LimeError {
        let envelope = try? JSONDecoder().decode(APIErrorEnvelope.self, from: data)
        let body = envelope?.error
        let message = Self.nonEmpty(body?.message) ?? "请求失败（\(httpResponse.statusCode)）。"
        let hint = Self.nonEmpty(body?.hint)
        let code = Self.nonEmpty(body?.code)
        if httpResponse.statusCode == 401 && triggersLogout {
            await onUnauthorized?()
            return .unauthorized(message: message, hint: hint, code: code)
        }
        return .server(status: httpResponse.statusCode, message: message, hint: hint, code: code)
    }

    private static func nonEmpty(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty else {
            return nil
        }
        return trimmed
    }
}

private struct VerifyResponse: Decodable {
    let ok: Bool
}

private struct APIErrorEnvelope: Decodable {
    struct Body: Decodable {
        let code: String?
        let message: String?
        let hint: String?
    }

    let error: Body
}

private struct CancelTurnResponse: Decodable {
    let cancelled: Bool
}

private struct SendChatMessageBody: Encodable {
    let sessionId: String?
    let message: String
    let model: String?
    let parentSessionId: String?
    let sessionName: String?
}

private struct NavigateChatTreeNodeBody: Encodable {
    let entryId: String
    let summarize: Bool
}

private struct ForkChatSessionBody: Encodable {
    let entryId: String
}

private struct UpdateDirectModelBody: Encodable {
    let model: String
}

private struct CopyAgentBody: Encodable {
    let targetId: String
    let name: String?
}

private struct RenameChatSessionBody: Encodable {
    let name: String?

    private enum CodingKeys: String, CodingKey {
        case name
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.container(keyedBy: CodingKeys.self)
        if let name {
            try container.encode(name, forKey: .name)
        } else {
            try container.encodeNil(forKey: .name)
        }
    }
}

struct SseLineBuffer {
    private var buffer: [UInt8] = []

    mutating func consume(_ byte: UInt8) -> [String] {
        if byte == 0x0A {
            buffer.append(byte)
            return drain()
        }
        if buffer.last == 0x0D {
            let lines = drain()
            buffer.append(byte)
            return lines
        }
        buffer.append(byte)
        return []
    }

    mutating func finish() -> [String] {
        guard !buffer.isEmpty else { return [] }
        return drain()
    }

    private mutating func drain() -> [String] {
        guard !buffer.isEmpty else { return [] }
        let line = String(decoding: buffer, as: UTF8.self)
        buffer.removeAll(keepingCapacity: true)
        return [line]
    }
}
