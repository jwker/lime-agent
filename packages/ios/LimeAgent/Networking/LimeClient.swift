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

    private func getData(path: String, queryItems: [URLQueryItem] = []) async throws -> Data {
        let base = baseURL.appending(path: path)
        let url: URL
        if queryItems.isEmpty {
            url = base
        } else {
            var components = URLComponents(url: base, resolvingAgainstBaseURL: false)
            components?.percentEncodedQuery = queryItems
                .map(Self.percentEncodedQueryItem)
                .joined(separator: "&")
            url = components?.url ?? base
        }
        var request = URLRequest(url: url)
        request.httpMethod = "GET"
        request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
        return try await perform(request)
    }

    private static func percentEncodedQueryItem(_ item: URLQueryItem) -> String {
        var allowed = CharacterSet.urlQueryAllowed
        allowed.remove(charactersIn: "+&=/")
        let name = item.name.addingPercentEncoding(withAllowedCharacters: allowed) ?? item.name
        let value = (item.value ?? "").addingPercentEncoding(withAllowedCharacters: allowed) ?? ""
        return "\(name)=\(value)"
    }

    private func perform(_ request: URLRequest) async throws -> Data {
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
            let envelope = try? JSONDecoder().decode(APIErrorEnvelope.self, from: data)
            let body = envelope?.error
            let message = Self.nonEmpty(body?.message) ?? "请求失败（\(httpResponse.statusCode)）。"
            let hint = Self.nonEmpty(body?.hint)
            let code = Self.nonEmpty(body?.code)
            if httpResponse.statusCode == 401 {
                await onUnauthorized?()
                throw LimeError.unauthorized(message: message, hint: hint, code: code)
            }
            throw LimeError.server(status: httpResponse.statusCode, message: message, hint: hint, code: code)
        }

        return data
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
