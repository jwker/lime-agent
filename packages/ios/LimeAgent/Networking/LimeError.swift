import Foundation

enum LimeError: Error, Equatable, Sendable {
    case network
    case unauthorized(message: String, hint: String?, code: String?)
    case server(status: Int, message: String, hint: String?, code: String?)
    case invalidResponse

    var userMessage: String {
        switch self {
        case .network:
            return "无法连接服务器，请确认 lime serve 正在运行。"
        case .unauthorized(let message, _, _), .server(_, let message, _, _):
            return message
        case .invalidResponse:
            return "服务器响应格式错误。"
        }
    }

    var hint: String? {
        switch self {
        case .unauthorized(_, let hint, _), .server(_, _, let hint, _):
            return hint
        case .network, .invalidResponse:
            return nil
        }
    }

    var isUnauthorized: Bool {
        if case .unauthorized = self {
            return true
        }
        return false
    }
}
