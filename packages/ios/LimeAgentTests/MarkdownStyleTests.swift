import Foundation
import SwiftUI
import Testing
@testable import LimeAgent

@Suite("Markdown typography styles")
struct MarkdownStyleTests {
    @Test func compactPresetMatchesSpecification() {
        let style = MarkdownStyle.compact
        #expect(style.bodyFontSize == 16)
        #expect(style.lineSpacing == 6)
        #expect(style.blockSpacing == 20)
        #expect(style.headingTopSpacing == 18)
        #expect(style.headingBottomSpacing == 26)
        #expect(style.headingLineSpacing == 3)
        #expect(style.codeFontSize == 14)
        #expect(style.inlineCodeFontSize == 14.5)
        #expect(style.codePaddingHorizontal == 13)
        #expect(style.codePaddingVertical == 12)
        #expect(style.codeHeaderPaddingHorizontal == 13)
        #expect(style.codeHeaderPaddingVertical == 8)
        #expect(style.listMarkerWidth == 18)
        #expect(style.listMarkerSpacing == 2)
        #expect(style.listItemSpacing == 6)
        #expect(style.listNestedIndent == 22)
        #expect(style.listBottomSpacing == 34)
        #expect(style.blockquoteBarWidth == 3)
        #expect(style.blockquoteIndent == 14)
        #expect(style.tableCellPaddingHorizontal == 9)
        #expect(style.tableCellPaddingVertical == 9)
        #expect(style.tableMinColumnWidth == 84)
        #expect(style.tableCornerRadius == 12)

        let expectedSizes: [CGFloat] = [24, 22, 20, 18, 16, 16]
        let expectedWeights: [Font.Weight] = [
            .bold, .bold, .semibold, .semibold, .semibold, .medium,
        ]
        for (index, expected) in expectedSizes.enumerated() {
            let heading = style.heading(level: index + 1)
            #expect(close(heading.fontSize, expected), "h\(index + 1)")
            #expect(heading.weight == expectedWeights[index], "h\(index + 1)")
            #expect(heading.usesSecondaryColor == (index >= 4), "h\(index + 1)")
        }
    }

    @Test func documentPresetMatchesSpecification() {
        let style = MarkdownStyle.document
        #expect(style.bodyFontSize == 16)
        #expect(style.lineSpacing == 6.5)
        #expect(style.blockSpacing == 22)
        #expect(style.headingTopSpacing == 20)
        #expect(style.headingBottomSpacing == 28)
        #expect(style.headingLineSpacing == 3)
        #expect(style.codeFontSize == 14.5)
        #expect(style.inlineCodeFontSize == 15)
        #expect(style.codePaddingHorizontal == 16)
        #expect(style.codePaddingVertical == 13)
        #expect(style.codeHeaderPaddingHorizontal == 16)
        #expect(style.codeHeaderPaddingVertical == 9)
        #expect(style.listMarkerWidth == 19)
        #expect(style.listMarkerSpacing == 2)
        #expect(style.listItemSpacing == 6)
        #expect(style.listNestedIndent == 26)
        #expect(style.listBottomSpacing == 38)
        #expect(style.blockquoteBarWidth == 3)
        #expect(style.blockquoteIndent == 17)
        #expect(style.tableCellPaddingHorizontal == 10)
        #expect(style.tableCellPaddingVertical == 10)
        #expect(style.tableMinColumnWidth == 92)
        #expect(style.tableCornerRadius == 14)
        #expect(style.inlineCodeFontSize > MarkdownStyle.compact.inlineCodeFontSize)
        #expect(style.tableCellPaddingHorizontal > MarkdownStyle.compact.tableCellPaddingHorizontal)
        #expect(style.tableCellPaddingVertical > MarkdownStyle.compact.tableCellPaddingVertical)
        #expect(style.tableMinColumnWidth > MarkdownStyle.compact.tableMinColumnWidth)
        #expect(style.tableCornerRadius > MarkdownStyle.compact.tableCornerRadius)
        #expect(style.codePaddingHorizontal > MarkdownStyle.compact.codePaddingHorizontal)
        #expect(style.codePaddingVertical > MarkdownStyle.compact.codePaddingVertical)
        #expect(
            style.codeHeaderPaddingHorizontal
                > MarkdownStyle.compact.codeHeaderPaddingHorizontal
        )
        #expect(
            style.codeHeaderPaddingVertical
                > MarkdownStyle.compact.codeHeaderPaddingVertical
        )

        let expectedSizes: [CGFloat] = [26, 23, 20, 18, 16, 16]
        let expectedWeights: [Font.Weight] = [
            .bold, .bold, .semibold, .semibold, .semibold, .medium,
        ]
        for (index, expected) in expectedSizes.enumerated() {
            let heading = style.heading(level: index + 1)
            #expect(close(heading.fontSize, expected), "h\(index + 1)")
            #expect(heading.weight == expectedWeights[index], "h\(index + 1)")
            #expect(heading.usesSecondaryColor == (index >= 4), "h\(index + 1)")
        }
        #expect(style.headingTopSpacing > MarkdownStyle.compact.headingTopSpacing)
        #expect(style.headingBottomSpacing > MarkdownStyle.compact.headingBottomSpacing)
        #expect(style.lineSpacing > MarkdownStyle.compact.lineSpacing)
        #expect(style.blockSpacing > MarkdownStyle.compact.blockSpacing)
        #expect(style.listBottomSpacing > MarkdownStyle.compact.listBottomSpacing)
    }

    @Test func headingHierarchyNeverIncreasesWithLevel() {
        for style in [MarkdownStyle.compact, .document] {
            let sizes = style.headings.map(\.fontSize)
            for index in 0..<4 {
                #expect(sizes[index] > sizes[index + 1], "h\(index + 1) > h\(index + 2)")
            }
            // h5 and h6 share the body size and are separated by weight.
            #expect(sizes[4] == style.bodyFontSize)
            #expect(sizes[5] == style.bodyFontSize)
            #expect(style.heading(level: 5).weight == .semibold)
            #expect(style.heading(level: 6).weight == .medium)
            #expect(style.heading(level: 0).fontSize == style.heading(level: 1).fontSize)
            #expect(style.heading(level: 9).fontSize == style.heading(level: 6).fontSize)
        }
    }

    @Test func dynamicTypeScalingScalesAllTokensProportionally() {
        for style in [MarkdownStyle.compact, .document] {
            let scaled = style.scaled(by: 1.5)
            #expect(close(scaled.bodyFontSize, style.bodyFontSize * 1.5))
            #expect(close(scaled.lineSpacing, style.lineSpacing * 1.5))
            #expect(close(scaled.blockSpacing, style.blockSpacing * 1.5))
            #expect(close(scaled.headingTopSpacing, style.headingTopSpacing * 1.5))
            #expect(close(scaled.headingBottomSpacing, style.headingBottomSpacing * 1.5))
            #expect(close(scaled.codeFontSize, style.codeFontSize * 1.5))
            #expect(close(scaled.inlineCodeFontSize, style.inlineCodeFontSize * 1.5))
            #expect(close(
                scaled.codePaddingHorizontal,
                style.codePaddingHorizontal * 1.5
            ))
            #expect(close(
                scaled.codePaddingVertical,
                style.codePaddingVertical * 1.5
            ))
            #expect(close(
                scaled.codeHeaderPaddingHorizontal,
                style.codeHeaderPaddingHorizontal * 1.5
            ))
            #expect(close(
                scaled.codeHeaderPaddingVertical,
                style.codeHeaderPaddingVertical * 1.5
            ))
            #expect(close(scaled.listMarkerWidth, style.listMarkerWidth * 1.5))
            #expect(close(scaled.listMarkerSpacing, style.listMarkerSpacing * 1.5))
            #expect(close(scaled.listItemSpacing, style.listItemSpacing * 1.5))
            #expect(close(scaled.listNestedIndent, style.listNestedIndent * 1.5))
            #expect(close(scaled.listBottomSpacing, style.listBottomSpacing * 1.5))
            #expect(close(scaled.blockquoteBarWidth, style.blockquoteBarWidth * 1.5))
            #expect(close(scaled.blockquoteIndent, style.blockquoteIndent * 1.5))
            #expect(close(
                scaled.tableCellPaddingHorizontal,
                style.tableCellPaddingHorizontal * 1.5
            ))
            #expect(close(
                scaled.tableCellPaddingVertical,
                style.tableCellPaddingVertical * 1.5
            ))
            #expect(close(
                scaled.tableMinColumnWidth,
                style.tableMinColumnWidth * 1.5
            ))
            #expect(close(
                scaled.tableCornerRadius,
                style.tableCornerRadius * 1.5
            ))
            for level in 1...6 {
                #expect(close(
                    scaled.heading(level: level).fontSize,
                    style.heading(level: level).fontSize * 1.5
                ))
                #expect(scaled.heading(level: level).weight == style.heading(level: level).weight)
            }
        }
    }

    @Test func blockLayoutPlacesHeadingSpacingAboveBelowAndClearsEdges() {
        for style in [MarkdownStyle.compact, .document] {
            let heading = style.layout(
                for: .heading(level: 2, content: []),
                isFirst: false,
                isLast: false
            )
            #expect(heading.top + style.blockSpacing > heading.bottom)
            #expect(heading.bottom > 0)

            let firstHeading = style.layout(
                for: .heading(level: 1, content: []),
                isFirst: true,
                isLast: false
            )
            #expect(firstHeading.top == 0)
            #expect(firstHeading.bottom == style.headingBottomSpacing)

            let lastHeading = style.layout(
                for: .heading(level: 6, content: []),
                isFirst: false,
                isLast: true
            )
            #expect(lastHeading.top == style.headingTopSpacing)
            #expect(lastHeading.bottom == 0)

            let paragraph = style.layout(
                for: .paragraph([]),
                isFirst: false,
                isLast: false
            )
            #expect(paragraph.top == 0)
            #expect(paragraph.bottom == style.blockSpacing)

            let list = style.layout(
                for: .list(MarkdownList(kind: .unordered, items: [])),
                isFirst: false,
                isLast: false
            )
            #expect(list.top == 0)
            #expect(list.bottom == style.listBottomSpacing)

            let divider = style.layout(
                for: .thematicBreak,
                isFirst: false,
                isLast: false
            )
            #expect(divider == paragraph)

            let last = style.layout(
                for: .blockquote([]),
                isFirst: false,
                isLast: true
            )
            #expect(last.bottom == 0)
        }
    }

    @Test func thematicBreakLayoutKeepsEqualSpaceAboveAndBelow() {
        for style in [MarkdownStyle.compact, .document] {
            let blocks: [MarkdownBlock] = [
                .heading(level: 2, content: []),
                .thematicBreak,
                .paragraph([]),
            ]
            let layouts = style.layouts(for: blocks)
            #expect(layouts.count == blocks.count)
            #expect(layouts[0].bottom == 0)
            #expect(layouts[1].top == style.blockSpacing)
            #expect(layouts[1].bottom == style.blockSpacing)
            #expect(layouts[2].top == 0)

            let leadingBreak = style.layouts(for: [.thematicBreak, .paragraph([])])
            #expect(leadingBreak[0].top == 0)
            #expect(leadingBreak[0].bottom == style.blockSpacing)
            #expect(leadingBreak[1].top == 0)

            let trailingBreak = style.layouts(for: [.paragraph([]), .thematicBreak])
            #expect(trailingBreak[0].bottom == 0)
            #expect(trailingBreak[1].top == style.blockSpacing)
            #expect(trailingBreak[1].bottom == 0)
        }
    }

    private func close(
        _ lhs: CGFloat,
        _ rhs: CGFloat,
        tolerance: CGFloat = 0.001
    ) -> Bool {
        abs(lhs - rhs) <= tolerance
    }
}
