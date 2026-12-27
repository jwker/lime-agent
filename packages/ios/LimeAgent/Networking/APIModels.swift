import Foundation

enum BuiltInAgentFeature: String, Equatable, Sendable {
    case directModel = "direct-model"
}

extension KeyedDecodingContainer {
    func decodeTolerantTrimmedString(forKey key: Key) -> String? {
        guard let value = try? decodeIfPresent(String.self, forKey: key) else {
            return nil
        }
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }

    func decodeTolerantBool(forKey key: Key) -> Bool? {
        try? decodeIfPresent(Bool.self, forKey: key)
    }
}

struct AgentSummary: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    let description: String
    let model: String?
    var icon: String? = nil
    var builtIn: Bool? = nil
    var readOnly: Bool? = nil
    var feature: String? = nil

    var isBuiltIn: Bool {
        builtIn == true
    }

    var isReadOnly: Bool {
        readOnly == true || isBuiltIn
    }

    var isDirectModel: Bool {
        feature == BuiltInAgentFeature.directModel.rawValue
    }

    var opensAgentDetail: Bool {
        !isReadOnly && !isDirectModel
    }

    var readOnlyStatusText: String? {
        isReadOnly || isDirectModel ? "只读" : nil
    }

    var actionHint: String {
        if isDirectModel {
            return "开始直连对话"
        }
        if isReadOnly {
            return "开始会话"
        }
        return "查看 Agent 详情"
    }
}

struct AgentTarget: Decodable, Equatable, Sendable {
    let id: String
    let name: String
    var icon: String? = nil
    var builtIn: Bool? = nil
    var readOnly: Bool? = nil
    var feature: String? = nil

    var isDirectModel: Bool {
        if let feature {
            return feature == BuiltInAgentFeature.directModel.rawValue
        }
        // 会话摘要中的 agent 仅包含 id/name/icon，缺少功能标识时
        // 用服务端固定的直连模型 id 兼容旧响应。
        return id == "direct-model"
    }
}

enum SessionNameSource: String, Decodable, Equatable, Sendable {
    case custom
    case `default`
}

struct ChatSessionSummary: Decodable, Equatable, Identifiable, Sendable {
    let id: String
    let name: String
    let createdAt: String
    let running: Bool
    let agent: AgentTarget
    let nameSource: SessionNameSource

    init(
        id: String,
        name: String,
        createdAt: String,
        running: Bool,
        agent: AgentTarget,
        nameSource: SessionNameSource = .default
    ) {
        self.id = id
        self.name = name
        self.createdAt = createdAt
        self.running = running
        self.agent = agent
        self.nameSource = nameSource
    }

    private enum CodingKeys: String, CodingKey {
        case id
        case name
        case createdAt
        case running
        case agent
        case nameSource
    }

    init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        id = try container.decode(String.self, forKey: .id)
        name = try container.decode(String.self, forKey: .name)
        createdAt = try container.decode(String.self, forKey: .createdAt)
        running = try container.decode(Bool.self, forKey: .running)
        agent = try container.decode(AgentTarget.self, forKey: .agent)
        nameSource = try container.decodeIfPresent(SessionNameSource.self, forKey: .nameSource) ?? .default
    }

    func withName(_ name: String, nameSource: SessionNameSource) -> ChatSessionSummary {
        ChatSessionSummary(
            id: id,
            name: name,
            createdAt: createdAt,
            running: running,
            agent: agent,
            nameSource: nameSource
        )
    }
}

struct AgentListResponse: Decodable, Sendable {
    let agents: [AgentSummary]
}

enum JSONValue: Codable, Equatable, Sendable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: any Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let value = try? container.decode(Bool.self) {
            self = .bool(value)
        } else if let value = try? container.decode(Double.self) {
            self = .number(value)
        } else if let value = try? container.decode(String.self) {
            self = .string(value)
        } else if let value = try? container.decode([JSONValue].self) {
            self = .array(value)
        } else if let value = try? container.decode([String: JSONValue].self) {
            self = .object(value)
        } else {
            throw DecodingError.dataCorruptedError(
                in: container,
                debugDescription: "无法解析 JSON 值。"
            )
        }
    }

    func encode(to encoder: any Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .null:
            try container.encodeNil()
        case .bool(let value):
            try container.encode(value)
        case .number(let value):
            try container.encode(value)
        case .string(let value):
            try container.encode(value)
        case .array(let values):
            try container.encode(values)
        case .object(let object):
            try container.encode(object)
        }
    }

    var prettyPrinted: String {
        render(level: 0)
    }

    private func render(level: Int) -> String {
        let indent = String(repeating: "  ", count: level)
        switch self {
        case .null:
            return "null"
        case .bool(let value):
            return value ? "true" : "false"
        case .number(let value):
            if value.isFinite, value.rounded() == value, abs(value) < 1e15 {
                return String(Int64(value))
            }
            return String(value)
        case .string(let value):
            return Self.quotedString(value)
        case .array(let values):
            guard !values.isEmpty else { return "[]" }
            let rows = values.map { "\(indent)  \($0.render(level: level + 1))" }
            return "[\n\(rows.joined(separator: ",\n"))\n\(indent)]"
        case .object(let object):
            guard !object.isEmpty else { return "{}" }
            let rows = object.keys.sorted().map { key in
                "\(indent)  \(Self.quotedString(key)): \(object[key]!.render(level: level + 1))"
            }
            return "{\n\(rows.joined(separator: ",\n"))\n\(indent)}"
        }
    }

    private static func quotedString(_ value: String) -> String {
        guard
            let data = try? JSONEncoder().encode(value),
            let encoded = String(data: data, encoding: .utf8)
        else {
            return "\"\(value)\""
        }
        return encoded
    }
}

struct AgentConfig: Decodable, Equatable, Sendable {
    let id: String
    let name: String
    let description: String
    var icon: String? = nil
    let model: String
    let thinking: String
    let tools: [String]
    let prompt: String
    let promptMode: String
    let extensions: [String]
    let skills: [String]
    let kind: String
    let runtime: String
    let inputSchema: JSONValue?
    let outputSchema: JSONValue?
}

struct AgentDetail: Decodable, Equatable, Sendable {
    let config: AgentConfig
    let unknownFields: [String: JSONValue]
    let warnings: [String]

    var hasUnknownFields: Bool {
        !unknownFields.isEmpty
    }

    var unknownFieldsJSON: String {
        JSONValue.object(unknownFields).prettyPrinted
    }
}

struct AgentDetailResponse: Decodable, Sendable {
    let agent: AgentDetail
}

struct AgentMeta: Decodable, Equatable, Sendable {
    let thinkingLevels: [String]
    let defaultTools: [String]
    let builtinTools: [String]
    let kinds: [String]
    let runtimes: [String]
    let promptModes: [String]
    let defaultModel: String?
}

struct ModelListResult: Decodable, Equatable, Sendable {
    let ok: Bool
    let output: String?
    let message: String?
}

struct DirectModelDefaultsResponse: Decodable, Equatable, Sendable {
    let model: String?

    private enum CodingKeys: String, CodingKey {
        case model
    }

    init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        model = container.decodeTolerantTrimmedString(forKey: .model)
    }
}

struct DirectModelUpdateResponse: Decodable, Equatable, Sendable {
    let model: String?
    let modelAvailable: Bool?

    private enum CodingKeys: String, CodingKey {
        case model
        case modelAvailable
    }

    init(from decoder: any Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        model = container.decodeTolerantTrimmedString(forKey: .model)
        modelAvailable = container.decodeTolerantBool(forKey: .modelAvailable)
    }
}

struct SyncErrorPayload: Decodable, Equatable, Sendable {
    let code: String?
    let message: String
    let hint: String?
}

struct AgentUpdateResponse: Decodable, Equatable, Sendable {
    let agent: AgentDetail
    let syncError: SyncErrorPayload?
}

struct AgentCreateInput: Encodable, Equatable, Sendable {
    let id: String
    let name: String
    let description: String
    let icon: String
    let model: String
    let thinking: String
    let tools: [String]
    let prompt: String
    let promptMode: String
    let kind: String
    let runtime: String
    let inputSchema: JSONValue?
    let outputSchema: JSONValue?
}

struct AgentUpdateInput: Encodable, Equatable, Sendable {
    let name: String
    let description: String
    let icon: String
    let model: String
    let thinking: String
    let tools: [String]
    let prompt: String
    let promptMode: String
    let extensions: [String]
    let skills: [String]
    let kind: String
    let runtime: String
    let inputSchema: JSONValue
    let outputSchema: JSONValue
}

struct ChatSessionsResponse: Decodable, Sendable {
    let sessions: [ChatSessionSummary]
}

struct ChatTrashItem: Decodable, Equatable, Identifiable, Sendable {
    let agent: AgentTarget
    let sessionId: String
    let name: String
    let deletedAt: String

    var id: String {
        "\(agent.id):\(sessionId)"
    }
}

struct ChatTrashResponse: Decodable, Sendable {
    let items: [ChatTrashItem]
}
