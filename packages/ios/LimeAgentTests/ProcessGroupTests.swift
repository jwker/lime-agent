import Foundation
import Testing
@testable import LimeAgent

private struct ProcessGroupingFixture: Decodable {
    let version: Int
    let cases: [ProcessGroupingFixtureCase]
}

private struct ProcessGroupingFixtureCase: Decodable {
    let id: String
    let name: String
    let running: Bool
    let items: [DisplayItem]
    let groups: [NormalizedProcessGroup]
}

struct NormalizedProcessGroup: Decodable, Equatable, Sendable {
    let itemIds: [String]
    let thinkingCount: Int
    let toolCount: Int
    let duration: String?
    let hasFailure: Bool
    let activeItemId: String?
}

extension ProcessGroup {
    var normalized: NormalizedProcessGroup {
        NormalizedProcessGroup(
            itemIds: itemIds,
            thinkingCount: thinkingCount,
            toolCount: toolCount,
            duration: duration,
            hasFailure: hasFailure,
            activeItemId: activeItemId
        )
    }
}

private func loadProcessGroupingFixture() throws -> ProcessGroupingFixture {
    let url = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent()
        .appendingPathComponent("../../../test-fixtures/process-item-grouping/cases.json")
        .standardizedFileURL
    let data = try Data(contentsOf: url)
    return try JSONDecoder().decode(ProcessGroupingFixture.self, from: data)
}

private func thinking(_ id: String, text: String = "") -> DisplayItem {
    .thinking(ChatThinkingItem(id: id, text: text))
}

private func tool(
    _ id: String,
    status: ChatToolCall.Status,
    name: String = "bash",
    input: String? = nil,
    output: String? = nil,
    startedAt: String? = nil,
    endedAt: String? = nil
) -> DisplayItem {
    .toolCall(ChatToolCall(
        id: id,
        name: name,
        status: status,
        input: input,
        output: output,
        startedAt: startedAt,
        endedAt: endedAt
    ))
}

private func user(_ id: String) -> DisplayItem {
    .userMessage(ChatUserMessage(
        id: id,
        text: "问题",
        createdAt: "2026-12-16T10:00:00.000Z"
    ))
}

private func assistant(_ id: String) -> DisplayItem {
    .assistantMessage(ChatAssistantMessage(id: id, text: "回答", createdAt: nil))
}

@Suite("Process group derivation")
struct ProcessGroupDerivationTests {

    @Test func sharedFixtureMatchesDerivedGroups() throws {
        let fixture = try loadProcessGroupingFixture()
        #expect(fixture.version == 1)
        #expect(Set(fixture.cases.map(\.id)) == Set([
            "interleaved-thinking-and-tools",
            "boundaries-break-groups",
            "single-process-item-group",
            "consecutive-groups",
            "running-tool-active",
            "running-thinking-active",
            "not-running-no-active",
            "failed-tool",
            "timestamps-missing-and-out-of-order",
            "pagination-boundary-merge",
            "duration-rounding-half-tenths",
        ]))

        for testCase in fixture.cases {
            let groups = ProcessGroupDerivation.deriveGroups(
                from: testCase.items,
                running: testCase.running
            )
            #expect(
                groups.map(\.normalized) == testCase.groups,
                "fixture case \(testCase.id)"
            )
        }
    }

    @Test func deriveRowsMergesConsecutiveProcessItemsAndPreservesOrder() {
        let items: [DisplayItem] = [
            user("u1"),
            thinking("t1", text: "分析"),
            tool(
                "tc1",
                status: .completed,
                name: "read",
                input: #"{"path":"src/a.ts"}"#,
                startedAt: "2026-12-16T10:00:00.000Z",
                endedAt: "2026-12-16T10:00:00.400Z"
            ),
            assistant("a1"),
            thinking("t2"),
        ]

        let rows = ProcessGroupDerivation.deriveRows(from: items, running: false)
        #expect(rows.map(\.id) == [
            "item:u1",
            "process-group:t1",
            "item:a1",
            "process-group:t2",
        ])
        guard case .processGroup(let firstGroup) = rows[1] else {
            Issue.record("expected first process group")
            return
        }
        #expect(firstGroup.itemIds == ["t1", "tc1"])
        #expect(firstGroup.thinkingCount == 1)
        #expect(firstGroup.toolCount == 1)
        #expect(firstGroup.duration == "0.4s")
        #expect(firstGroup.hasFailure == false)
        #expect(firstGroup.activeItemId == nil)
    }

    @Test func boundariesBreakGroupsAndEmptyInputHasNoGroups() {
        let items: [DisplayItem] = [
            user("u1"),
            thinking("t1"),
            tool("tc1", status: .completed),
            assistant("a1"),
            thinking("t2"),
            tool("tc2", status: .failed),
            .error(ChatErrorItem(id: "e1", message: "失败", code: "X")),
            thinking("t3"),
        ]

        let groups = ProcessGroupDerivation.deriveGroups(from: items, running: false)
        #expect(groups.map(\.itemIds) == [
            ["t1", "tc1"],
            ["t2", "tc2"],
            ["t3"],
        ])
        #expect(ProcessGroupDerivation.deriveGroups(from: [], running: true).isEmpty)
        #expect(ProcessGroupDerivation.deriveGroups(
            from: [user("u1"), assistant("a1")],
            running: true
        ).isEmpty)
    }

    @Test func runningToolIsActiveAndSummaryMatchesSharedSemantics() {
        let items: [DisplayItem] = [
            user("u1"),
            thinking("t1", text: "需要运行命令"),
            tool(
                "tc1",
                status: .running,
                name: "bash",
                input: #"{"command":"ls -la"}"#,
                startedAt: "2026-12-16T10:00:00.000Z"
            ),
        ]

        let group = ProcessGroupDerivation.deriveGroups(from: items, running: true)[0]
        #expect(group.activeItemId == "tc1")
        #expect(group.duration == nil)
        let summary = ProcessGroupSummary(group: group, expanded: false)
        #expect(summary.label == "过程")
        #expect(summary.thinkingText == "思考 ×1")
        #expect(summary.toolText == "工具 ×1")
        #expect(summary.durationText == nil)
        #expect(summary.failureText == nil)
        #expect(summary.activeText == "bash · ls -la 运行中")
        #expect(summary.statsText == "思考 ×1 · 工具 ×1")
        #expect(summary.accessibilityLabel == "展开过程组：过程，思考 ×1，工具 ×1，bash · ls -la 运行中")
        #expect(summary.accessibilityHint == "展开过程明细")
    }

    @Test func runningTrailingThinkingIsActiveOnlyAtEndOfLoadedList() {
        let trailing: [DisplayItem] = [
            user("u1"),
            tool(
                "tc1",
                status: .completed,
                name: "read",
                startedAt: "2026-12-16T10:00:00.000Z",
                endedAt: "2026-12-16T10:00:00.200Z"
            ),
            thinking("t1", text: "继续分析"),
        ]

        let trailingGroup = ProcessGroupDerivation.deriveGroups(from: trailing, running: true)[0]
        #expect(trailingGroup.activeItemId == "t1")
        let summary = ProcessGroupSummary(group: trailingGroup, expanded: false)
        #expect(summary.activeText == "正在思考…")
        #expect(summary.accessibilityLabel == "展开过程组：过程，思考 ×1，工具 ×1，0.2s，正在思考…")

        let interrupted = trailing + [assistant("a1")]
        let interruptedGroup = ProcessGroupDerivation.deriveGroups(
            from: interrupted,
            running: true
        )[0]
        #expect(interruptedGroup.activeItemId == nil)
        #expect(ProcessGroupSummary(group: interruptedGroup, expanded: false).activeText == nil)
    }

    @Test func failedToolsDriveFailureCountAndExpandedLabel() {
        let items: [DisplayItem] = [
            tool(
                "tc1",
                status: .failed,
                input: #"{"command":"false"}"#,
                output: "退出码 1",
                startedAt: "2026-12-16T10:00:00.000Z",
                endedAt: "2026-12-16T10:00:00.400Z"
            ),
            tool("tc2", status: .failed),
            thinking("t1"),
        ]

        let group = ProcessGroupDerivation.deriveGroups(from: items, running: false)[0]
        #expect(group.hasFailure)
        #expect(group.failedToolCount == 2)
        #expect(group.duration == nil)
        let summary = ProcessGroupSummary(group: group, expanded: true)
        #expect(summary.failureText == "2 项失败")
        #expect(summary.statsText == "思考 ×1 · 工具 ×2")
        #expect(summary.accessibilityLabel == "收起过程组：过程，思考 ×1，工具 ×2，2 项失败")
        #expect(summary.accessibilityHint == "收起过程明细")
    }

    @Test func summaryUsesEarliestStartLatestEndAndItemPresentationsKeepDetails() {
        let items: [DisplayItem] = [
            thinking("t1", text: "先看代码"),
            tool(
                "tc1",
                status: .completed,
                name: "read",
                input: #"{"path":"src/a.ts"}"#,
                output: "let a = 1",
                startedAt: "2026-12-16T10:00:00.000Z",
                endedAt: "2026-12-16T10:00:00.400Z"
            ),
            tool(
                "tc2",
                status: .completed,
                name: "bash",
                input: #"{"command":"ls"}"#,
                output: "a.ts",
                startedAt: "2026-12-16T10:00:01.000Z",
                endedAt: "2026-12-16T10:00:02.200Z"
            ),
        ]

        let group = ProcessGroupDerivation.deriveGroups(from: items, running: false)[0]
        let summary = ProcessGroupSummary(group: group, expanded: false)
        #expect(group.duration == "2.2s")
        #expect(summary.durationText == "2.2s")
        #expect(summary.statsText == "思考 ×1 · 工具 ×2 · 2.2s")
        #expect(summary.accessibilityLabel == "展开过程组：过程，思考 ×1，工具 ×2，2.2s")

        #expect(group.items[0].processPresentation == .thinking())
        let toolPresentation = group.items[1].processPresentation
        #expect(toolPresentation?.title == "read")
        #expect(toolPresentation?.summary == "src/a.ts")
        #expect(toolPresentation?.statusText == "完成 0.4s")
        #expect(toolPresentation?.icon == .file)
        guard case .toolCall(let tool) = group.items[1] else {
            Issue.record("expected tool item")
            return
        }
        #expect(tool.input == #"{"path":"src/a.ts"}"#)
        #expect(tool.output == "let a = 1")
    }

    @Test func paginationBoundaryMergeCombinesAdjacentGroups() throws {
        let fixture = try loadProcessGroupingFixture()
        let testCase = try #require(
            fixture.cases.first { $0.id == "pagination-boundary-merge" }
        )
        let splitIndex = 2
        let earlierPage = Array(testCase.items.prefix(splitIndex))
        let recentPage = Array(testCase.items.dropFirst(splitIndex))

        #expect(ProcessGroupDerivation.deriveGroups(from: earlierPage, running: false).count == 1)
        #expect(ProcessGroupDerivation.deriveGroups(from: recentPage, running: false).count == 1)

        let merged = ProcessGroupDerivation.deriveGroups(
            from: earlierPage + recentPage,
            running: false
        )
        #expect(merged.map(\.normalized) == testCase.groups)
    }

    @Test func notRunningGroupsNeverExposeActiveItem() {
        let items: [DisplayItem] = [
            tool("tc1", status: .running, name: "bash", input: #"{"command":"sleep"}"#),
            thinking("t1"),
        ]

        let group = ProcessGroupDerivation.deriveGroups(from: items, running: false)[0]
        #expect(group.activeItemId == nil)
        #expect(ProcessGroupSummary(group: group, expanded: false).activeText == nil)
    }

    @Test func itemDetailsAndAccessibilityUseSharedPresentationSources() {
        let thinkingItem = thinking("t1", text: "思考全文")
        #expect(thinkingItem.processDetail == .thinking(text: "思考全文"))
        #expect(thinkingItem.processAccessibilityLabel == "思考内容")
        #expect(thinkingItem.processAccessibilityHint(expanded: false) == "展开详情")
        #expect(thinkingItem.processAccessibilityHint(expanded: true) == "收起详情")

        let completed = tool(
            "tc1",
            status: .completed,
            name: "read",
            input: #"{"path":"src/a.ts"}"#,
            output: "let a = 1",
            startedAt: "2026-12-16T10:00:00.000Z",
            endedAt: "2026-12-16T10:00:00.400Z"
        )
        #expect(completed.processDetail == .tool(
            input: #"{"path":"src/a.ts"}"#,
            output: "let a = 1",
            outputIsError: false
        ))
        #expect(completed.processAccessibilityLabel == "read，src/a.ts，完成 0.4s")
        #expect(completed.processAccessibilityHint(expanded: true) == "收起详情")

        let failed = tool(
            "tc2",
            status: .failed,
            input: #"{"command":"false"}"#,
            output: "退出码 1"
        )
        #expect(failed.processDetail == .tool(
            input: #"{"command":"false"}"#,
            output: "退出码 1",
            outputIsError: true
        ))
        #expect(failed.processAccessibilityLabel == "bash，false，失败")
        #expect(user("u1").processDetail == nil)
        #expect(user("u1").processAccessibilityLabel == nil)
    }

    @Test func paginationAnchorTargetsExpandedItemOrCollapsedGroup() {
        let items: [DisplayItem] = [
            thinking("t-old"),
            tool(
                "tc-old",
                status: .completed,
                name: "read",
                startedAt: "2026-12-16T10:00:00.000Z",
                endedAt: "2026-12-16T10:00:00.500Z"
            ),
            thinking("t-new"),
            tool(
                "tc-new",
                status: .completed,
                startedAt: "2026-12-16T10:00:01.000Z",
                endedAt: "2026-12-16T10:00:01.700Z"
            ),
            assistant("a1"),
        ]
        let rows = ProcessGroupDerivation.deriveRows(from: items, running: false)
        let group = ProcessGroupDerivation.deriveGroups(from: items, running: false)[0]
        var state = ProcessGroupExpansionState()
        #expect(!state.isExpanded(group))
        #expect(ProcessGroupDerivation.anchorTarget(
            containing: "t-new",
            in: rows,
            expansionState: state
        ) == .row("process-group:t-old"))

        state.toggle(group)
        #expect(ProcessGroupDerivation.anchorTarget(
            containing: "t-new",
            in: rows,
            expansionState: state
        ) == .processItem("t-new"))
        #expect(ProcessGroupDerivation.anchorTarget(
            containing: "t-old",
            in: rows,
            expansionState: state
        ) == .processItem("t-old"))
        #expect(ProcessGroupDerivation.anchorTarget(
            containing: "a1",
            in: rows,
            expansionState: state
        ) == .row("item:a1"))
        #expect(ProcessGroupDerivation.anchorTarget(
            containing: "missing",
            in: rows,
            expansionState: state
        ) == nil)

        let failedRows = ProcessGroupDerivation.deriveRows(
            from: [tool("tf1", status: .failed), thinking("t2")],
            running: false
        )
        #expect(ProcessGroupDerivation.anchorTarget(
            containing: "t2",
            in: failedRows,
            expansionState: ProcessGroupExpansionState()
        ) == .processItem("t2"))
    }
}

@Suite("Process group expansion and summary state")
struct ProcessGroupExpansionTests {
    @Test func failuresDefaultExpandedAndManualStatePersistsAcrossStreaming() {
        var state = ProcessGroupExpansionState()
        let normalGroup = ProcessGroupDerivation.deriveGroups(
            from: [tool("tc1", status: .completed)],
            running: false
        )[0]
        #expect(!state.isExpanded(normalGroup))

        state.toggle(normalGroup)
        #expect(state.isExpanded(normalGroup))

        let streamedNormal = ProcessGroupDerivation.deriveGroups(
            from: [tool("tc1", status: .completed), tool("tc2", status: .running)],
            running: true
        )[0]
        #expect(state.isExpanded(streamedNormal))

        let failedGroup = ProcessGroupDerivation.deriveGroups(
            from: [tool("tf1", status: .failed)],
            running: false
        )[0]
        #expect(state.isExpanded(failedGroup))

        state.toggle(failedGroup)
        #expect(!state.isExpanded(failedGroup))

        let streamedFailure = ProcessGroupDerivation.deriveGroups(
            from: [tool("tf1", status: .failed), tool("tf2", status: .failed)],
            running: true
        )[0]
        #expect(!state.isExpanded(streamedFailure))

        let otherFailedGroup = ProcessGroupDerivation.deriveGroups(
            from: [tool("tf3", status: .failed)],
            running: false
        )[0]
        #expect(state.isExpanded(otherFailedGroup))
    }

    @Test func resetAndPruneReturnGroupsToDefaults() {
        var state = ProcessGroupExpansionState()
        let normalGroup = ProcessGroupDerivation.deriveGroups(
            from: [tool("tc1", status: .completed)],
            running: false
        )[0]
        let failedGroup = ProcessGroupDerivation.deriveGroups(
            from: [tool("tf1", status: .failed)],
            running: false
        )[0]

        state.toggle(normalGroup)
        state.toggle(failedGroup)
        #expect(state.isExpanded(normalGroup))
        #expect(!state.isExpanded(failedGroup))

        state.prune(keeping: ["tc1"])
        #expect(state.isExpanded(normalGroup))
        #expect(state.isExpanded(failedGroup))

        state.reset()
        #expect(!state.isExpanded(normalGroup))
        #expect(state.isExpanded(failedGroup))
    }

    @Test func summaryWithoutInputUsesToolNameOnlyForActiveState() {
        let items: [DisplayItem] = [
            tool("tc1", status: .running, name: "bash"),
        ]
        let group = ProcessGroupDerivation.deriveGroups(from: items, running: true)[0]
        let summary = ProcessGroupSummary(group: group, expanded: false)
        #expect(summary.activeText == "bash 运行中")
        #expect(summary.accessibilityLabel == "展开过程组：过程，工具 ×1，bash 运行中")

        let sortedObject = ProcessGroupDerivation.deriveGroups(
            from: [
                tool("tc2", status: .running, name: "bash", input: #"{"z":1,"a":2}"#),
            ],
            running: true
        )[0]
        #expect(ProcessGroupSummary(group: sortedObject, expanded: false).activeText
            == #"bash · {"a":2,"z":1} 运行中"#)

        let jsonArray = ProcessGroupDerivation.deriveGroups(
            from: [
                tool("tc3", status: .running, name: "bash", input: #"["x","y"]"#),
            ],
            running: true
        )[0]
        #expect(ProcessGroupSummary(group: jsonArray, expanded: false).activeText
            == #"bash · ["x","y"] 运行中"#)
    }
}
