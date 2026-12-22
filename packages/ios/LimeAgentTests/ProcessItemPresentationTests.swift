import Foundation
import Testing
@testable import LimeAgent

@Suite("Process item presentation")
struct ProcessItemPresentationTests {
    @Test func thinkingUsesThinkingTitleSummaryAndIcon() {
        #expect(ProcessItemPresentation.thinking() == ProcessItemPresentation(
            icon: .thinking,
            title: "思考",
            summary: "思考过程",
            statusText: nil,
            toolStatus: nil
        ))
    }

    @Test func toolCallStatusMapsToLabelsAndDuration() {
        let running = ChatToolCall(
            id: "t1",
            name: "bash",
            status: .running,
            input: #"{"command":"swift test"}"#,
            output: nil,
            startedAt: "2026-12-16T10:00:00.000Z",
            endedAt: nil
        )
        let runningPresentation = ProcessItemPresentation.toolCall(running)
        #expect(runningPresentation.statusText == "运行中")
        #expect(runningPresentation.toolStatus == .running)
        #expect(runningPresentation.icon == .terminal)
        #expect(runningPresentation.title == "bash")
        #expect(runningPresentation.summary == "swift test")

        let completed = ChatToolCall(
            id: "t2",
            name: "read",
            status: .completed,
            input: #"{"path":"README.md"}"#,
            output: "# Lime",
            startedAt: "2026-12-16T10:00:00.000Z",
            endedAt: "2026-12-16T10:00:01.500Z"
        )
        let completedPresentation = ProcessItemPresentation.toolCall(completed)
        #expect(completedPresentation.statusText == "完成 1.5s")
        #expect(completedPresentation.toolStatus == .completed)
        #expect(completedPresentation.icon == .file)
        #expect(completedPresentation.summary == "README.md")

        let failed = ChatToolCall(
            id: "t3",
            name: "grep",
            status: .failed,
            input: #"{"pattern":"TODO"}"#,
            output: "permission denied",
            startedAt: "2026-12-16T10:00:00.000Z",
            endedAt: "2026-12-16T10:00:00.200Z"
        )
        let failedPresentation = ProcessItemPresentation.toolCall(failed)
        #expect(failedPresentation.statusText == "失败 0.2s")
        #expect(failedPresentation.toolStatus == .failed)
        #expect(failedPresentation.icon == .file)
        #expect(failedPresentation.summary == "TODO")
    }

    @Test func durationRequiresOrderedValidTimestamps() {
        #expect(ToolCallSummary.durationText(
            startedAt: "2026-12-16T10:00:00Z",
            endedAt: "2026-12-16T10:00:02Z"
        ) == "2.0s")
        #expect(ToolCallSummary.durationText(
            startedAt: "2026-12-16T10:00:00.000Z",
            endedAt: "2026-12-16T10:00:00.150Z"
        ) == "0.2s")
        #expect(ToolCallSummary.durationText(
            startedAt: "2026-12-16T10:00:00.000Z",
            endedAt: "2026-12-16T10:00:00.250Z"
        ) == "0.3s")
        #expect(ToolCallSummary.durationText(
            startedAt: "2026-12-16T10:00:00.000Z",
            endedAt: "2026-12-16T10:00:00.450Z"
        ) == "0.5s")
        #expect(ToolCallSummary.durationText(
            startedAt: "2026-12-16T10:00:00.000Z",
            endedAt: "2026-12-16T10:00:00.000Z"
        ) == "0.0s")
        #expect(ToolCallSummary.durationText(
            startedAt: "2026-12-16T10:00:02.000Z",
            endedAt: "2026-12-16T10:00:01.000Z"
        ) == nil)
        #expect(ToolCallSummary.durationText(
            startedAt: "2026-12-16T10:00:00.000Z",
            endedAt: nil
        ) == nil)
        #expect(ToolCallSummary.durationText(startedAt: "not a date", endedAt: "not a date") == nil)

        let completedWithoutTimestamps = ChatToolCall(
            id: "t1",
            name: "read",
            status: .completed,
            input: nil,
            output: nil,
            startedAt: "2026-12-16T10:00:00.000Z",
            endedAt: nil
        )
        #expect(ProcessItemPresentation.toolCall(completedWithoutTimestamps).statusText == "完成")
    }

    @Test func toolInputSummaryUsesKnownKeysThenFirstNonEmptyLine() {
        #expect(ToolCallSummary.summarize(
            #"{"command":"ls","path":"Sources/App.swift"}"#
        ) == "Sources/App.swift")
        #expect(ToolCallSummary.summarize(
            #"{"command":"swift test\n--filter Foo"}"#
        ) == "swift test")
        #expect(ToolCallSummary.summarize(
            #"{"description":"  查找配置  "}"#
        ) == "查找配置")
        #expect(ToolCallSummary.summarize(
            #"{"other":"value"}"#
        ) == #"{"other":"value"}"#)
        #expect(ToolCallSummary.summarize(#"{"z":1,"a":2}"#) == #"{"a":2,"z":1}"#)
        #expect(ToolCallSummary.summarize("{\n  \"other\": 1\n}") == #"{"other":1}"#)
        #expect(ToolCallSummary.summarize(#"["a","b"]"#) == #"["a","b"]"#)
        #expect(ToolCallSummary.summarize("42") == "42")
        #expect(ToolCallSummary.summarize("true") == "true")
        #expect(ToolCallSummary.summarize("\n  ls -la\n  more") == "ls -la")
        #expect(ToolCallSummary.summarize(#""plain query""#) == "plain query")
        #expect(ToolCallSummary.summarize(nil) == "")
        #expect(ToolCallSummary.summarize("   ") == "")
    }
}
