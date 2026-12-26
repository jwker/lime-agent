import Foundation

struct ChatUserMessage: Decodable, Equatable, Sendable {
    let id: String
    let text: String
    let createdAt: String
}

struct ChatAssistantMessage: Decodable, Equatable, Sendable {
    let id: String
    let text: String
    let createdAt: String?
}

struct ChatThinkingItem: Decodable, Equatable, Sendable {
    let id: String
    let text: String
}

struct ChatToolCall: Decodable, Equatable, Sendable {
    enum Status: String, Decodable, Equatable, Sendable {
        case running
        case completed
        case failed
    }

    let id: String
    let name: String
    let status: Status
    let input: String?
    let output: String?
    let startedAt: String?
    let endedAt: String?
}

struct ChatErrorItem: Decodable, Equatable, Sendable {
    let id: String
    let message: String
    let code: String?

    var isCancellation: Bool {
        code == "CHAT_TURN_CANCELLED"
    }

    var displayTitle: String {
        isCancellation ? "回合已取消" : "本回合运行失败"
    }
}

enum DisplayItem: Decodable, Equatable, Sendable, Identifiable {
    case userMessage(ChatUserMessage)
    case assistantMessage(ChatAssistantMessage)
    case thinking(ChatThinkingItem)
    case toolCall(ChatToolCall)
    case error(ChatErrorItem)

    private enum CodingKeys: String, CodingKey {
        case type
    }

    var id: String {
        switch self {
        case .userMessage(let message):
            return message.id
        case .assistantMessage(let message):
            return message.id
        case .thinking(let item):
            return item.id
        case .toolCall(let item):
            return item.id
        case .error(let item):
            return item.id
        }
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let type = try container.decode(String.self, forKey: .type)
        switch type {
        case "user_message":
            self = .userMessage(try ChatUserMessage(from: decoder))
        case "assistant_message":
            self = .assistantMessage(try ChatAssistantMessage(from: decoder))
        case "thinking":
            self = .thinking(try ChatThinkingItem(from: decoder))
        case "tool_call":
            self = .toolCall(try ChatToolCall(from: decoder))
        case "error":
            self = .error(try ChatErrorItem(from: decoder))
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .type,
                in: container,
                debugDescription: "Unknown display item type: \(type)"
            )
        }
    }
}

struct ChatHistoryResponse: Decodable, Equatable, Sendable {
    let items: [DisplayItem]
    let nextCursor: String?
    let running: Bool
    let model: String?
    let modelAvailable: Bool?

    private enum CodingKeys: String, CodingKey {
        case items
        case nextCursor
        case running
        case model
        case modelAvailable
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        items = try container.decode([DisplayItem].self, forKey: .items)
        nextCursor = try container.decodeIfPresent(String.self, forKey: .nextCursor)
        running = try container.decodeIfPresent(Bool.self, forKey: .running) ?? false
        model = container.decodeTolerantTrimmedString(forKey: .model)
        modelAvailable = container.decodeTolerantBool(forKey: .modelAvailable)
    }
}

enum ChatTreeNodeKind: String, Decodable, Equatable, Sendable {
    case userMessage = "user_message"
    case assistantMessage = "assistant_message"
    case process
    case branchSummary = "branch_summary"
    case compaction
}

struct ChatTreeNode: Decodable, Equatable, Sendable, Identifiable {
    let entryId: String
    let kind: ChatTreeNodeKind
    let text: String
    let title: String?
    let createdAt: String?
    let isActive: Bool
    let isCurrent: Bool
    let children: [ChatTreeNode]

    var id: String { entryId }
}

struct ChatTreeResponse: Decodable, Equatable, Sendable {
    let roots: [ChatTreeNode]
    let activeLeafId: String?
}

struct NavigateChatTreeResponse: Decodable, Equatable, Sendable {
    let editorText: String?
}

struct ChatBranchSessionSummary: Decodable, Equatable, Sendable {
    let id: String
    let name: String
    let nameSource: SessionNameSource?
    let createdAt: String
    let running: Bool
}

struct ChatBranchDraft: Decodable, Equatable, Sendable {
    let sourceSessionId: String
    let sessionName: String
}

struct ForkChatSessionResponse: Decodable, Equatable, Sendable {
    let editorText: String
    let session: ChatBranchSessionSummary?
    let draft: ChatBranchDraft?
}

struct CloneChatSessionResponse: Decodable, Equatable, Sendable {
    let session: ChatBranchSessionSummary
}
