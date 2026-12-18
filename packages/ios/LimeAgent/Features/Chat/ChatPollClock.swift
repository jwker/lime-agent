import Foundation

protocol ChatPollClock: Sendable {
    func sleep(for duration: Duration) async throws
}

struct SystemChatPollClock: ChatPollClock {
    func sleep(for duration: Duration) async throws {
        try await Task.sleep(for: duration)
    }
}
