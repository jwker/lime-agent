import Foundation
import Testing
@testable import LimeAgent

@Suite("Assistant answer actions")
struct AnswerActionsTests {
    private func assistant(_ id: String, text: String = "回答") -> DisplayItem {
        .assistantMessage(
            ChatAssistantMessage(
                id: id,
                text: text,
                createdAt: "2026-12-27T00:00:00.000Z"
            )
        )
    }

    private func user(_ id: String) -> DisplayItem {
        .userMessage(
            ChatUserMessage(
                id: id,
                text: "问题",
                createdAt: "2026-12-27T00:00:00.000Z"
            )
        )
    }

    @Test func streamingAssistantIsLastAssistantMessageWhileRunning() {
        let items: [DisplayItem] = [
            user("u1"),
            assistant("a1"),
            .thinking(ChatThinkingItem(id: "t1", text: "思考")),
            assistant("a2"),
        ]

        #expect(
            ProcessGroupDerivation.streamingAssistantMessageId(
                in: items,
                running: true
            ) == "a2"
        )
    }

    @Test func noStreamingAssistantWhenNotRunning() {
        let items: [DisplayItem] = [
            user("u1"),
            assistant("a1"),
        ]

        #expect(
            ProcessGroupDerivation.streamingAssistantMessageId(
                in: items,
                running: false
            ) == nil
        )
    }

    @Test func noStreamingAssistantWhenItemsHaveNoAssistantMessage() {
        let items: [DisplayItem] = [
            user("u1"),
            .thinking(ChatThinkingItem(id: "t1", text: "思考")),
        ]

        #expect(
            ProcessGroupDerivation.streamingAssistantMessageId(
                in: items,
                running: true
            ) == nil
        )
    }
}
