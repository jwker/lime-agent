import Foundation

enum ChatTurnStatus: String, Decodable, Equatable, Sendable {
    case completed
    case cancelled
    case failed
}

enum ChatEvent: Equatable, Sendable {
    case turnStart(runId: String, sessionId: String, userItem: ChatUserMessage, model: String?)
    case itemStart(item: DisplayItem)
    case itemDelta(itemId: String, delta: String)
    case itemEnd(item: DisplayItem)
    case error(item: ChatErrorItem)
    case turnEnd(runId: String, status: ChatTurnStatus)

    var typeName: String {
        switch self {
        case .turnStart:
            return "turn_start"
        case .itemStart:
            return "item_start"
        case .itemDelta:
            return "item_delta"
        case .itemEnd:
            return "item_end"
        case .error:
            return "error"
        case .turnEnd:
            return "turn_end"
        }
    }
}

extension ChatEvent: Decodable {
    private enum CodingKeys: String, CodingKey {
        case type
        case runId
        case sessionId
        case userItem
        case model
        case item
        case itemId
        case delta
        case status
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let type = try container.decode(String.self, forKey: .type)
        switch type {
        case "turn_start":
            let userItem = try container.decode(DisplayItem.self, forKey: .userItem)
            guard case .userMessage(let message) = userItem else {
                throw DecodingError.dataCorruptedError(
                    forKey: .userItem,
                    in: container,
                    debugDescription: "turn_start userItem must be user_message"
                )
            }
            self = .turnStart(
                runId: try container.decode(String.self, forKey: .runId),
                sessionId: try container.decode(String.self, forKey: .sessionId),
                userItem: message,
                model: container.decodeTolerantTrimmedString(forKey: .model)
            )
        case "item_start":
            self = .itemStart(item: try container.decode(DisplayItem.self, forKey: .item))
        case "item_delta":
            self = .itemDelta(
                itemId: try container.decode(String.self, forKey: .itemId),
                delta: try container.decode(String.self, forKey: .delta)
            )
        case "item_end":
            self = .itemEnd(item: try container.decode(DisplayItem.self, forKey: .item))
        case "error":
            let item = try container.decode(DisplayItem.self, forKey: .item)
            guard case .error(let errorItem) = item else {
                throw DecodingError.dataCorruptedError(
                    forKey: .item,
                    in: container,
                    debugDescription: "error item must be error"
                )
            }
            self = .error(item: errorItem)
        case "turn_end":
            self = .turnEnd(
                runId: try container.decode(String.self, forKey: .runId),
                status: try container.decode(ChatTurnStatus.self, forKey: .status)
            )
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .type,
                in: container,
                debugDescription: "Unknown chat event type: \(type)"
            )
        }
    }
}
