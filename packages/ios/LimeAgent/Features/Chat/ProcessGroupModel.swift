import Foundation

struct ProcessGroup: Equatable, Sendable, Identifiable {
    let itemIds: [String]
    let items: [DisplayItem]
    let thinkingCount: Int
    let toolCount: Int
    let failedToolCount: Int
    let duration: String?
    let activeItemId: String?

    var id: String {
        "process-group:\(itemIds.first ?? "")"
    }

    var hasFailure: Bool {
        failedToolCount > 0
    }
}

enum ChatDisplayRow: Equatable, Sendable, Identifiable {
    case item(DisplayItem)
    case processGroup(ProcessGroup)

    var id: String {
        switch self {
        case .item(let item):
            return "item:\(item.id)"
        case .processGroup(let group):
            return group.id
        }
    }
}

enum ProcessGroupScrollAnchor: Equatable, Sendable {
    case row(String)
    case processItem(String)
}

enum ProcessItemDetail: Equatable, Sendable {
    case thinking(text: String)
    case tool(input: String?, output: String?, outputIsError: Bool)
}

enum ProcessGroupDerivation {
    static func deriveRows(
        from items: [DisplayItem],
        running: Bool
    ) -> [ChatDisplayRow] {
        var rows: [ChatDisplayRow] = []
        var buffer: [DisplayItem] = []

        func flushBuffer(trailing: Bool) {
            guard !buffer.isEmpty else { return }
            rows.append(.processGroup(makeGroup(buffer, running: running, trailing: trailing)))
            buffer.removeAll(keepingCapacity: true)
        }

        for item in items {
            if item.isProcessItem {
                buffer.append(item)
            } else {
                flushBuffer(trailing: false)
                rows.append(.item(item))
            }
        }
        flushBuffer(trailing: true)
        return rows
    }

    static func deriveGroups(
        from items: [DisplayItem],
        running: Bool
    ) -> [ProcessGroup] {
        deriveRows(from: items, running: running).compactMap { row in
            guard case .processGroup(let group) = row else { return nil }
            return group
        }
    }

    static func streamingAssistantMessageId(
        in items: [DisplayItem],
        running: Bool
    ) -> String? {
        guard running else { return nil }
        for item in items.reversed() {
            if case .assistantMessage(let message) = item {
                return message.id
            }
        }
        return nil
    }

    static func anchorTarget(
        containing itemId: String,
        in rows: [ChatDisplayRow],
        expansionState: ProcessGroupExpansionState
    ) -> ProcessGroupScrollAnchor? {
        for row in rows {
            switch row {
            case .item(let item):
                if item.id == itemId {
                    return .row(row.id)
                }
            case .processGroup(let group):
                if group.itemIds.contains(itemId) {
                    return expansionState.isExpanded(group)
                        ? .processItem(itemId)
                        : .row(row.id)
                }
            }
        }
        return nil
    }

    private static func makeGroup(
        _ items: [DisplayItem],
        running: Bool,
        trailing: Bool
    ) -> ProcessGroup {
        var thinkingCount = 0
        var toolCount = 0
        var failedToolCount = 0
        for item in items {
            switch item {
            case .thinking:
                thinkingCount += 1
            case .toolCall(let tool):
                toolCount += 1
                if tool.status == .failed {
                    failedToolCount += 1
                }
            case .userMessage, .assistantMessage, .error:
                break
            }
        }
        return ProcessGroup(
            itemIds: items.map(\.id),
            items: items,
            thinkingCount: thinkingCount,
            toolCount: toolCount,
            failedToolCount: failedToolCount,
            duration: groupDuration(items),
            activeItemId: activeItemId(items, running: running, trailing: trailing)
        )
    }

    private static func groupDuration(_ items: [DisplayItem]) -> String? {
        var earliestStart: Date?
        var latestEnd: Date?
        var toolCount = 0
        for item in items {
            guard case .toolCall(let tool) = item else { continue }
            toolCount += 1
            if tool.status == .running {
                return nil
            }
            guard let range = ToolCallSummary.durationRange(
                startedAt: tool.startedAt,
                endedAt: tool.endedAt
            ) else {
                return nil
            }
            earliestStart = min(earliestStart ?? range.start, range.start)
            latestEnd = max(latestEnd ?? range.end, range.end)
        }
        guard toolCount > 0, let earliestStart, let latestEnd else { return nil }
        return ToolCallSummary.formatDuration(
            seconds: latestEnd.timeIntervalSince(earliestStart)
        )
    }

    private static func activeItemId(
        _ items: [DisplayItem],
        running: Bool,
        trailing: Bool
    ) -> String? {
        guard running, let last = items.last else { return nil }
        if case .toolCall(let tool) = last, tool.status == .running {
            return tool.id
        }
        if case .thinking(let thinking) = last, trailing {
            return thinking.id
        }
        for item in items.reversed() {
            if case .toolCall(let tool) = item, tool.status == .running {
                return tool.id
            }
        }
        return nil
    }
}

struct ProcessGroupExpansionState: Equatable, Sendable {
    private var overrides: [String: Bool] = [:]

    func isExpanded(_ group: ProcessGroup) -> Bool {
        for id in group.itemIds {
            if let override = overrides[id] {
                return override
            }
        }
        return group.hasFailure
    }

    mutating func setExpanded(_ expanded: Bool, for group: ProcessGroup) {
        for id in group.itemIds {
            overrides[id] = expanded
        }
    }

    mutating func toggle(_ group: ProcessGroup) {
        setExpanded(!isExpanded(group), for: group)
    }

    mutating func prune(keeping ids: Set<String>) {
        overrides = overrides.filter { ids.contains($0.key) }
    }

    mutating func reset() {
        overrides.removeAll()
    }
}

struct ProcessGroupSummary: Equatable, Sendable {
    let thinkingText: String?
    let toolText: String?
    let durationText: String?
    let failureText: String?
    let activeText: String?
    let accessibilityLabel: String
    let accessibilityHint: String

    var label: String {
        "过程"
    }

    var statsText: String? {
        let parts = [thinkingText, toolText, durationText].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    init(group: ProcessGroup, expanded: Bool) {
        let thinking = group.thinkingCount > 0 ? "思考 ×\(group.thinkingCount)" : nil
        let tools = group.toolCount > 0 ? "工具 ×\(group.toolCount)" : nil
        let failedCount = group.failedToolCount
        let failure = failedCount > 0 ? "\(failedCount) 项失败" : nil
        let active = Self.activeText(for: group)

        thinkingText = thinking
        toolText = tools
        durationText = group.duration
        failureText = failure
        activeText = active

        let pieces = [
            "过程",
            thinking,
            tools,
            group.duration,
            failure,
            active,
        ].compactMap { $0 }
        accessibilityLabel = "\(expanded ? "收起" : "展开")过程组：\(pieces.joined(separator: "，"))"
        accessibilityHint = expanded ? "收起过程明细" : "展开过程明细"
    }

    private static func activeText(for group: ProcessGroup) -> String? {
        guard
            let activeItemId = group.activeItemId,
            let active = group.items.first(where: { $0.id == activeItemId })
        else { return nil }
        switch active {
        case .thinking:
            return "正在思考…"
        case .toolCall(let tool):
            let summary = ToolCallSummary.summarize(tool.input)
            return summary.isEmpty
                ? "\(tool.name) 运行中"
                : "\(tool.name) · \(summary) 运行中"
        case .userMessage, .assistantMessage, .error:
            return nil
        }
    }
}

extension DisplayItem {
    var isProcessItem: Bool {
        switch self {
        case .thinking, .toolCall:
            return true
        case .userMessage, .assistantMessage, .error:
            return false
        }
    }

    var processPresentation: ProcessItemPresentation? {
        switch self {
        case .thinking:
            return .thinking()
        case .toolCall(let tool):
            return .toolCall(tool)
        case .userMessage, .assistantMessage, .error:
            return nil
        }
    }

    var processDetail: ProcessItemDetail? {
        switch self {
        case .thinking(let thinking):
            return .thinking(text: thinking.text)
        case .toolCall(let tool):
            return .tool(
                input: tool.input,
                output: tool.output,
                outputIsError: tool.status == .failed
            )
        case .userMessage, .assistantMessage, .error:
            return nil
        }
    }

    var processAccessibilityLabel: String? {
        guard let presentation = processPresentation else { return nil }
        if case .thinking = self {
            return "思考内容"
        }
        return [presentation.title, presentation.summary, presentation.statusText ?? ""]
            .filter { !$0.isEmpty }
            .joined(separator: "，")
    }

    func processAccessibilityHint(expanded: Bool) -> String {
        expanded ? "收起详情" : "展开详情"
    }
}
