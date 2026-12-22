import CoreGraphics
import Foundation

struct MarkdownTableGrid: Equatable, Sendable {
    let columnCount: Int
    let alignments: [MarkdownTableAlignment?]
    let header: [[MarkdownInline]]
    let rows: [[[MarkdownInline]]]

    init(table: MarkdownTable) {
        let rowColumnCount = table.rows.reduce(0) { current, row in
            max(current, row.count)
        }
        let count = max(table.header.count, max(rowColumnCount, table.alignments.count))
        columnCount = count
        header = Self.normalized(table.header, columnCount: count)
        rows = table.rows.map { Self.normalized($0, columnCount: count) }
        alignments = (0..<count).map { index in
            index < table.alignments.count ? table.alignments[index] : nil
        }
    }

    func alignment(forColumn index: Int) -> MarkdownTableAlignment? {
        guard alignments.indices.contains(index) else { return nil }
        return alignments[index]
    }

    private static func normalized(
        _ cells: [[MarkdownInline]],
        columnCount: Int
    ) -> [[MarkdownInline]] {
        if cells.count >= columnCount {
            return cells
        }
        return cells + Array(repeating: [], count: columnCount - cells.count)
    }
}

enum MarkdownTableColumnSizing {
    static func widths(
        intrinsic: [CGFloat],
        minimum: CGFloat,
        availableWidth: CGFloat
    ) -> [CGFloat] {
        guard !intrinsic.isEmpty else { return [] }
        let minimum = minimum.isFinite ? max(minimum, 0) : 0
        var widths = intrinsic.map { width in
            width.isFinite ? max(width, minimum) : minimum
        }
        let total = widths.reduce(0, +)
        if availableWidth.isFinite, availableWidth > total {
            let extra = (availableWidth - total) / CGFloat(widths.count)
            for index in widths.indices {
                widths[index] += extra
            }
        }
        return widths
    }
}
