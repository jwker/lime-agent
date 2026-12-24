import SwiftUI

struct MarkdownHeadingStyle: Equatable, Sendable {
    let fontSize: CGFloat
    let weight: Font.Weight
    let usesSecondaryColor: Bool
}

struct MarkdownBlockLayout: Equatable, Sendable {
    let top: CGFloat
    let bottom: CGFloat
}

struct MarkdownStyle: Equatable, Sendable {
    let bodyFontSize: CGFloat
    let lineSpacing: CGFloat
    let blockSpacing: CGFloat
    let headingTopSpacing: CGFloat
    let headingBottomSpacing: CGFloat
    let headingLineSpacing: CGFloat
    let codeFontSize: CGFloat
    let inlineCodeFontSize: CGFloat
    let codePaddingHorizontal: CGFloat
    let codePaddingVertical: CGFloat
    let codeHeaderPaddingHorizontal: CGFloat
    let codeHeaderPaddingVertical: CGFloat
    let listMarkerWidth: CGFloat
    let listMarkerSpacing: CGFloat
    let listItemSpacing: CGFloat
    let listNestedIndent: CGFloat
    let listBottomSpacing: CGFloat
    let blockquoteBarWidth: CGFloat
    let blockquoteIndent: CGFloat
    let tableCellPaddingHorizontal: CGFloat
    let tableCellPaddingVertical: CGFloat
    let tableMinColumnWidth: CGFloat
    let tableCornerRadius: CGFloat
    let headings: [MarkdownHeadingStyle]

    static let compact = MarkdownStyle(
        bodyFontSize: 16,
        lineSpacing: 6,
        blockSpacing: 20,
        headingTopSpacing: 18,
        headingBottomSpacing: 26,
        headingLineSpacing: 3,
        codeFontSize: 14,
        inlineCodeFontSize: 14.5,
        codePaddingHorizontal: 13,
        codePaddingVertical: 12,
        codeHeaderPaddingHorizontal: 13,
        codeHeaderPaddingVertical: 8,
        listMarkerWidth: 18,
        listMarkerSpacing: 2,
        listItemSpacing: 6,
        listNestedIndent: 22,
        listBottomSpacing: 34,
        blockquoteBarWidth: 3,
        blockquoteIndent: 14,
        tableCellPaddingHorizontal: 9,
        tableCellPaddingVertical: 9,
        tableMinColumnWidth: 84,
        tableCornerRadius: 12,
        headings: [
            MarkdownHeadingStyle(fontSize: 24, weight: .bold, usesSecondaryColor: false),
            MarkdownHeadingStyle(fontSize: 22, weight: .bold, usesSecondaryColor: false),
            MarkdownHeadingStyle(fontSize: 20, weight: .semibold, usesSecondaryColor: false),
            MarkdownHeadingStyle(fontSize: 18, weight: .semibold, usesSecondaryColor: false),
            MarkdownHeadingStyle(fontSize: 16, weight: .semibold, usesSecondaryColor: true),
            MarkdownHeadingStyle(fontSize: 16, weight: .medium, usesSecondaryColor: true),
        ]
    )

    static let document = MarkdownStyle(
        bodyFontSize: 16,
        lineSpacing: 6.5,
        blockSpacing: 22,
        headingTopSpacing: 20,
        headingBottomSpacing: 28,
        headingLineSpacing: 3,
        codeFontSize: 14.5,
        inlineCodeFontSize: 15,
        codePaddingHorizontal: 16,
        codePaddingVertical: 13,
        codeHeaderPaddingHorizontal: 16,
        codeHeaderPaddingVertical: 9,
        listMarkerWidth: 19,
        listMarkerSpacing: 2,
        listItemSpacing: 6,
        listNestedIndent: 26,
        listBottomSpacing: 38,
        blockquoteBarWidth: 3,
        blockquoteIndent: 17,
        tableCellPaddingHorizontal: 10,
        tableCellPaddingVertical: 10,
        tableMinColumnWidth: 92,
        tableCornerRadius: 14,
        headings: [
            MarkdownHeadingStyle(fontSize: 26, weight: .bold, usesSecondaryColor: false),
            MarkdownHeadingStyle(fontSize: 23, weight: .bold, usesSecondaryColor: false),
            MarkdownHeadingStyle(fontSize: 20, weight: .semibold, usesSecondaryColor: false),
            MarkdownHeadingStyle(fontSize: 18, weight: .semibold, usesSecondaryColor: false),
            MarkdownHeadingStyle(fontSize: 16, weight: .semibold, usesSecondaryColor: true),
            MarkdownHeadingStyle(fontSize: 16, weight: .medium, usesSecondaryColor: true),
        ]
    )

    func heading(level: Int) -> MarkdownHeadingStyle {
        let index = min(max(level, 1), headings.count) - 1
        return headings[index]
    }

    func layout(
        for block: MarkdownBlock,
        isFirst: Bool,
        isLast: Bool
    ) -> MarkdownBlockLayout {
        switch block {
        case .heading:
            return MarkdownBlockLayout(
                top: isFirst ? 0 : headingTopSpacing,
                bottom: isLast ? 0 : headingBottomSpacing
            )
        case .paragraph, .blockquote, .codeBlock, .thematicBreak, .table:
            return MarkdownBlockLayout(
                top: 0,
                bottom: isLast ? 0 : blockSpacing
            )
        case .list:
            return MarkdownBlockLayout(
                top: 0,
                bottom: isLast ? 0 : listBottomSpacing
            )
        }
    }

    func layouts(for blocks: [MarkdownBlock]) -> [MarkdownBlockLayout] {
        blocks.indices.map { index in
            let block = blocks[index]
            let isFirst = index == blocks.startIndex
            let isLast = index == blocks.index(before: blocks.endIndex)
            let previousIsBreak = index > blocks.startIndex
                && blocks[blocks.index(before: index)] == .thematicBreak
            let nextIsBreak = index < blocks.index(before: blocks.endIndex)
                && blocks[blocks.index(after: index)] == .thematicBreak

            if block == .thematicBreak {
                return MarkdownBlockLayout(
                    top: isFirst ? 0 : blockSpacing,
                    bottom: isLast ? 0 : blockSpacing
                )
            }

            let base = layout(for: block, isFirst: isFirst, isLast: isLast)
            return MarkdownBlockLayout(
                top: previousIsBreak ? 0 : base.top,
                bottom: nextIsBreak ? 0 : base.bottom
            )
        }
    }

    func scaled(by scale: CGFloat) -> MarkdownStyle {
        guard scale != 1 else { return self }
        return MarkdownStyle(
            bodyFontSize: bodyFontSize * scale,
            lineSpacing: lineSpacing * scale,
            blockSpacing: blockSpacing * scale,
            headingTopSpacing: headingTopSpacing * scale,
            headingBottomSpacing: headingBottomSpacing * scale,
            headingLineSpacing: headingLineSpacing * scale,
            codeFontSize: codeFontSize * scale,
            inlineCodeFontSize: inlineCodeFontSize * scale,
            codePaddingHorizontal: codePaddingHorizontal * scale,
            codePaddingVertical: codePaddingVertical * scale,
            codeHeaderPaddingHorizontal: codeHeaderPaddingHorizontal * scale,
            codeHeaderPaddingVertical: codeHeaderPaddingVertical * scale,
            listMarkerWidth: listMarkerWidth * scale,
            listMarkerSpacing: listMarkerSpacing * scale,
            listItemSpacing: listItemSpacing * scale,
            listNestedIndent: listNestedIndent * scale,
            listBottomSpacing: listBottomSpacing * scale,
            blockquoteBarWidth: blockquoteBarWidth * scale,
            blockquoteIndent: blockquoteIndent * scale,
            tableCellPaddingHorizontal: tableCellPaddingHorizontal * scale,
            tableCellPaddingVertical: tableCellPaddingVertical * scale,
            tableMinColumnWidth: tableMinColumnWidth * scale,
            tableCornerRadius: tableCornerRadius * scale,
            headings: headings.map { heading in
                MarkdownHeadingStyle(
                    fontSize: heading.fontSize * scale,
                    weight: heading.weight,
                    usesSecondaryColor: heading.usesSecondaryColor
                )
            }
        )
    }
}

enum MarkdownSurface: Equatable, Sendable {
    case chatAssistant
    case chatUser
    case workspaceDocument

    var style: MarkdownStyle {
        switch self {
        case .chatAssistant, .chatUser:
            return .compact
        case .workspaceDocument:
            return .document
        }
    }

    var palette: MarkdownColorPalette {
        switch self {
        case .chatAssistant, .workspaceDocument:
            return .standard
        case .chatUser:
            return .userBubble
        }
    }
}
