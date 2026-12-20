import Foundation

struct LoadFailure: Equatable, Sendable {
    let message: String
    let hint: String?

    init(message: String, hint: String? = nil) {
        self.message = message
        self.hint = hint
    }

    init(_ error: LimeError) {
        self.init(message: error.userMessage, hint: error.hint)
    }

    var displayText: String {
        [message, hint]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
    }
}
