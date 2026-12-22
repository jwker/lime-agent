import SwiftUI

struct MarkdownTableView: View {
    let table: MarkdownTable
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette
    let tones: MarkdownTextTones

    @State private var availableWidth: CGFloat = 0

    private var grid: MarkdownTableGrid {
        MarkdownTableGrid(table: table)
    }

    private var allRows: [[[MarkdownInline]]] {
        [grid.header] + grid.rows
    }

    var body: some View {
        if grid.columnCount > 0 {
            ScrollView(.horizontal, showsIndicators: true) {
                MarkdownTableGridLayout(
                    columnCount: grid.columnCount,
                    rowCount: allRows.count,
                    minimumColumnWidth: style.tableMinColumnWidth,
                    availableWidth: availableWidth
                ) {
                    ForEach(Array(allRows.enumerated()), id: \.offset) { rowIndex, row in
                        ForEach(0..<grid.columnCount, id: \.self) { column in
                            cellView(
                                row[column],
                                rowIndex: rowIndex,
                                column: column
                            )
                        }
                    }
                }
                .frame(minWidth: availableWidth, alignment: .leading)
            }
            .accessibilityLabel("可横向滚动的表格")
            .onGeometryChange(for: CGFloat.self) { geometry in
                geometry.size.width
            } action: { _, width in
                if width > 0, width != availableWidth {
                    availableWidth = width
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: style.tableCornerRadius, style: .continuous))
            .overlay(
                RoundedRectangle(cornerRadius: style.tableCornerRadius, style: .continuous)
                    .stroke(palette.tableDivider, lineWidth: 1)
            )
        }
    }

    private func cellView(
        _ cell: [MarkdownInline],
        rowIndex: Int,
        column: Int
    ) -> some View {
        let isHeader = rowIndex == 0
        let alignment = alignment(for: column)
        let showsDivider = rowIndex < allRows.count - 1
        return MarkdownInlineFlowView(
            content: cell,
            fontSize: style.bodyFontSize,
            weight: isHeader ? .bold : .regular,
            textColor: isHeader ? palette.tableHeaderText : tones.body,
            strongColor: isHeader ? palette.tableHeaderText : tones.strong,
            lineSpacing: style.lineSpacing,
            options: options,
            style: style,
            palette: palette,
            alignment: alignment
        )
        .padding(.horizontal, style.tableCellPaddingHorizontal)
        .padding(.vertical, style.tableCellPaddingVertical)
        .frame(
            maxWidth: .infinity,
            maxHeight: .infinity,
            alignment: cellFrameAlignment(for: alignment)
        )
        .background(
            isHeader ? palette.tableHeaderBackground : Color.clear
        )
        .overlay(alignment: .bottom) {
            if showsDivider {
                Rectangle()
                    .fill(palette.tableDivider)
                    .frame(height: 1)
            }
        }
    }

    private func alignment(for column: Int) -> MarkdownInlineAlignment {
        grid.alignment(forColumn: column)?.inlineAlignment ?? .leading
    }

    private func cellFrameAlignment(for alignment: MarkdownInlineAlignment) -> Alignment {
        switch alignment {
        case .leading:
            return .topLeading
        case .center:
            return .top
        case .trailing:
            return .topTrailing
        }
    }
}

private struct MarkdownTableGridLayout: Layout {
    let columnCount: Int
    let rowCount: Int
    let minimumColumnWidth: CGFloat
    let availableWidth: CGFloat

    func sizeThatFits(
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) -> CGSize {
        let widths = columnWidths(subviews: subviews)
        let heights = rowHeights(subviews: subviews, widths: widths)
        return CGSize(
            width: widths.reduce(0, +),
            height: heights.reduce(0, +)
        )
    }

    func placeSubviews(
        in bounds: CGRect,
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) {
        let widths = columnWidths(subviews: subviews)
        let heights = rowHeights(subviews: subviews, widths: widths)
        var y = bounds.minY
        for row in 0..<rowCount {
            var x = bounds.minX
            for column in 0..<columnCount {
                let index = row * columnCount + column
                if subviews.indices.contains(index) {
                    subviews[index].place(
                        at: CGPoint(x: x, y: y),
                        anchor: .topLeading,
                        proposal: ProposedViewSize(
                            width: widths[column],
                            height: heights[row]
                        )
                    )
                }
                x += widths[column]
            }
            y += heights[row]
        }
    }

    private func columnWidths(subviews: Subviews) -> [CGFloat] {
        guard columnCount > 0 else { return [] }
        var intrinsic = Array(repeating: CGFloat.zero, count: columnCount)
        for row in 0..<rowCount {
            for column in 0..<columnCount {
                let index = row * columnCount + column
                guard subviews.indices.contains(index) else { continue }
                let size = subviews[index].sizeThatFits(.unspecified)
                if size.width.isFinite {
                    intrinsic[column] = max(intrinsic[column], size.width)
                }
            }
        }
        return MarkdownTableColumnSizing.widths(
            intrinsic: intrinsic,
            minimum: minimumColumnWidth,
            availableWidth: availableWidth
        )
    }

    private func rowHeights(subviews: Subviews, widths: [CGFloat]) -> [CGFloat] {
        var heights = Array(repeating: CGFloat.zero, count: rowCount)
        for row in 0..<rowCount {
            var height: CGFloat = 0
            for column in 0..<columnCount {
                let index = row * columnCount + column
                guard subviews.indices.contains(index) else { continue }
                let size = subviews[index].sizeThatFits(
                    ProposedViewSize(width: widths[column], height: nil)
                )
                if size.height.isFinite {
                    height = max(height, size.height)
                }
            }
            heights[row] = height
        }
        return heights
    }
}

extension MarkdownTableAlignment {
    var inlineAlignment: MarkdownInlineAlignment {
        switch self {
        case .left:
            return .leading
        case .center:
            return .center
        case .right:
            return .trailing
        }
    }
}
