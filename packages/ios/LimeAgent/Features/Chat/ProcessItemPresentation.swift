import Foundation

struct ProcessItemPresentation: Equatable, Sendable {
    enum Icon: Equatable, Sendable {
        case thinking
        case file
        case terminal
    }

    let icon: Icon
    let title: String
    let summary: String
    let statusText: String?
    let toolStatus: ChatToolCall.Status?

    static func thinking() -> ProcessItemPresentation {
        ProcessItemPresentation(
            icon: .thinking,
            title: "思考",
            summary: "思考过程",
            statusText: nil,
            toolStatus: nil
        )
    }

    static func toolCall(_ item: ChatToolCall) -> ProcessItemPresentation {
        let duration = ToolCallSummary.durationText(startedAt: item.startedAt, endedAt: item.endedAt)
        let statusText = duration.map { "\(item.status.label) \($0)" } ?? item.status.label
        return ProcessItemPresentation(
            icon: ToolCallSummary.isFileTool(item.name) ? .file : .terminal,
            title: item.name,
            summary: ToolCallSummary.summarize(item.input),
            statusText: statusText,
            toolStatus: item.status
        )
    }
}

extension ChatToolCall.Status {
    var label: String {
        switch self {
        case .running:
            return "运行中"
        case .completed:
            return "完成"
        case .failed:
            return "失败"
        }
    }
}

enum ToolCallSummary {
    private static let summaryKeys = [
        "path", "file_path", "filePath", "command", "pattern",
        "query", "url", "description", "prompt", "target",
    ]
    private static let fileTools: Set<String> = [
        "read", "write", "edit", "ls", "list", "grep", "find", "glob", "search",
    ]

    static func isFileTool(_ name: String) -> Bool {
        fileTools.contains(name.lowercased())
    }

    static func summarize(_ input: String?) -> String {
        guard let input else { return "" }
        let trimmed = input.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return "" }

        guard
            let data = trimmed.data(using: .utf8),
            let parsed = try? JSONSerialization.jsonObject(with: data, options: [.fragmentsAllowed])
        else {
            return compactLine(trimmed)
        }

        if let string = parsed as? String {
            return compactLine(string)
        }
        if let object = parsed as? [String: Any] {
            for key in summaryKeys {
                if let value = object[key] as? String,
                   !value.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    return compactLine(value)
                }
            }
        }
        if parsed is NSNull {
            return "null"
        }
        if let data = try? JSONSerialization.data(
            withJSONObject: parsed,
            options: [.fragmentsAllowed, .sortedKeys]
        ),
           let compact = String(data: data, encoding: .utf8) {
            return compactLine(compact)
        }
        return compactLine(trimmed)
    }

    static func durationRange(startedAt: String?, endedAt: String?) -> (start: Date, end: Date)? {
        guard
            let startedAt,
            let endedAt,
            let start = Timestamp.parse(startedAt),
            let end = Timestamp.parse(endedAt),
            end >= start
        else { return nil }
        return (start, end)
    }

    static func formatDuration(seconds: TimeInterval) -> String {
        let milliseconds = max(0, Int((seconds * 1000).rounded()))
        let tenths = (milliseconds + 50) / 100
        return "\(tenths / 10).\(tenths % 10)s"
    }

    static func durationText(startedAt: String?, endedAt: String?) -> String? {
        guard let range = durationRange(startedAt: startedAt, endedAt: endedAt) else {
            return nil
        }
        return formatDuration(seconds: range.end.timeIntervalSince(range.start))
    }

    private static func compactLine(_ text: String) -> String {
        text.split(whereSeparator: \.isNewline)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .first { !$0.isEmpty } ?? ""
    }
}
