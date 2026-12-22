import Foundation
import Testing
@testable import LimeAgent

@Suite("SSE parser")
struct SseParserTests {
    private func event(_ type: String, data: String) -> String {
        "event: \(type)\ndata: \(data)\n\n"
    }

    private let turnStart = #"{"type":"turn_start","runId":"r1","sessionId":"s1","userItem":{"type":"user_message","id":"u1","text":"你好","createdAt":"2026-12-16T10:00:00.000Z"}}"#
    private let delta = #"{"type":"item_delta","itemId":"a1","delta":"世界"}"#
    private let turnEnd = #"{"type":"turn_end","runId":"r1","status":"completed"}"#

    private var expectedEvents: [ChatEvent] {
        [
            .turnStart(
                runId: "r1",
                sessionId: "s1",
                userItem: ChatUserMessage(
                    id: "u1",
                    text: "你好",
                    createdAt: "2026-12-16T10:00:00.000Z"
                ),
                model: nil
            ),
            .itemDelta(itemId: "a1", delta: "世界"),
            .turnEnd(runId: "r1", status: .completed),
        ]
    }

    @Test func parsesStreamAcrossArbitraryChunkBoundaries() throws {
        let stream = event("turn_start", data: turnStart)
            + event("item_delta", data: delta)
            + event("turn_end", data: turnEnd)

        for chunkSize in [1, 2, 3, 5, 7, 13] {
            var parser = SseParser()
            var events: [ChatEvent] = []
            var index = stream.startIndex
            while index < stream.endIndex {
                let end = stream.index(index, offsetBy: chunkSize, limitedBy: stream.endIndex) ?? stream.endIndex
                events.append(contentsOf: try parser.push(String(stream[index..<end])))
                index = end
            }
            events.append(contentsOf: try parser.finish())
            #expect(events == expectedEvents, "chunk size \(chunkSize)")
        }
    }

    @Test func supportsCRLFCommentsMultiDataLinesAndMissingTrailingBlankLine() throws {
        let multiLineData = #"event: item_delta\ndata: {"type":"item_delta",\ndata: "itemId":"a1",\ndata: "delta":"世界"}"#
        let stream = ": keep-alive\r\n\r\n"
            + "event: turn_start\r\ndata: \(turnStart)\r\n\r\n"
            + ": another comment\n"
            + multiLineData.replacingOccurrences(of: "\\n", with: "\n")
            + "\r\n\r\n"
            + "event: turn_end\ndata: \(turnEnd)"
        var parser = SseParser()
        var events = try parser.push(stream)
        events.append(contentsOf: try parser.finish())

        #expect(events == expectedEvents)
    }

    @Test func carriageReturnSplitAcrossChunksIsHandledAsLineEnding() throws {
        let stream = "event: item_delta\rdata: \(delta)\r\revent: turn_end\r\ndata: \(turnEnd)\r\n\r" + "\n"
        var parser = SseParser()
        var events: [ChatEvent] = []
        for scalar in stream.unicodeScalars {
            events.append(contentsOf: try parser.push(String(scalar)))
        }
        events.append(contentsOf: try parser.finish())
        #expect(events == [
            .itemDelta(itemId: "a1", delta: "世界"),
            .turnEnd(runId: "r1", status: .completed),
        ])
    }

    @Test func ignoresUnknownFieldsBlankLinesAndLinesWithoutData() throws {
        let stream = "id: 42\nretry: 1000\n\n"
            + "event: item_delta\n\n"
            + ": comment only\n\n"
            + "data: \(delta)\n\n"
        var parser = SseParser()
        let events = try parser.push(stream) + (try parser.finish())
        #expect(events == [.itemDelta(itemId: "a1", delta: "世界")])
    }

    @Test func rejectsInvalidPayloadsAndMismatchedEventTypes() {
        assertInvalidPayload(event("turn_end", data: turnStart))
        assertInvalidPayload(event("item_delta", data: turnEnd))
        assertInvalidPayload("event: item_delta\ndata: not json\n\n")
        assertInvalidPayload("event: item_delta\ndata: {\"type\":\"unknown\"}\n\n")
        assertInvalidPayload("event: item_delta\ndata: {\"type\":\"turn_end\",\"runId\":\"r1\",\"status\":\"broken\"}\n\n")
        assertInvalidPayload("event: turn_start\ndata: {\"type\":\"turn_start\",\"runId\":\"r1\",\"sessionId\":\"s1\",\"userItem\":{\"type\":\"assistant_message\",\"id\":\"a1\",\"text\":\"x\"}}\n\n")
        assertInvalidPayload("event: error\ndata: {\"type\":\"error\",\"item\":{\"type\":\"thinking\",\"id\":\"t1\",\"text\":\"x\"}}\n\n")
    }

    @Test func displaysItemsFromItemStartItemEndAndErrorEvents() throws {
        let stream = "event: item_start\ndata: {\"type\":\"item_start\",\"item\":{\"type\":\"thinking\",\"id\":\"t1\",\"text\":\"先想\"}}\n\n"
            + "event: item_start\ndata: {\"type\":\"item_start\",\"item\":{\"type\":\"assistant_message\",\"id\":\"a1\",\"text\":\"\"}}\n\n"
            + "event: item_end\ndata: {\"type\":\"item_end\",\"item\":{\"type\":\"tool_call\",\"id\":\"tool1\",\"name\":\"read\",\"status\":\"completed\",\"input\":\"{\\\"path\\\":\\\"README.md\\\"}\",\"output\":\"# Lime\",\"startedAt\":\"2026-12-16T10:00:00.000Z\",\"endedAt\":\"2026-12-16T10:00:01.000Z\"}}\n\n"
            + "event: error\ndata: {\"type\":\"error\",\"item\":{\"type\":\"error\",\"id\":\"e1\",\"message\":\"模型失败\",\"code\":\"MODEL_ERROR\"}}\n\n"
        var parser = SseParser()
        let events = try parser.push(stream) + (try parser.finish())
        #expect(events == [
            .itemStart(item: .thinking(ChatThinkingItem(id: "t1", text: "先想"))),
            .itemStart(item: .assistantMessage(ChatAssistantMessage(id: "a1", text: "", createdAt: nil))),
            .itemEnd(item: .toolCall(ChatToolCall(
                id: "tool1",
                name: "read",
                status: .completed,
                input: #"{"path":"README.md"}"#,
                output: "# Lime",
                startedAt: "2026-12-16T10:00:00.000Z",
                endedAt: "2026-12-16T10:00:01.000Z"
            ))),
            .error(item: ChatErrorItem(id: "e1", message: "模型失败", code: "MODEL_ERROR")),
        ])
    }

    private func assertInvalidPayload(_ text: String) {
        do {
            var parser = SseParser()
            _ = try parser.push(text)
            _ = try parser.finish()
            Issue.record("Expected invalid payload for \(text)")
        } catch let error as SseParserError {
            #expect(error == .invalidPayload)
        } catch {
            Issue.record("Unexpected error \(error)")
        }
    }
}
