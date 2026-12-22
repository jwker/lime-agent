import Foundation
import SwiftUI
import Testing
@testable import LimeAgent

@Suite("Markdown typography styles")
struct MarkdownStyleTests {
    @Test func compactPresetMatchesSpecification() {
        let style = MarkdownStyle.compact
        #expect(style.bodyFontSize == 15)
        #expect(style.lineSpacing == 5)
        #expect(style.blockSpacing == 9)
        #expect(style.codeFontSize == 12.5)
        #expect(style.codePaddingHorizontal == 12)
        #expect(style.codePaddingVertical == 11)
        #expect(style.codeHeaderPaddingHorizontal == 12)
        #expect(style.codeHeaderPaddingVertical == 7)
        #expect(style.listItemSpacing == 3)
        #expect(style.tableCellPaddingHorizontal == 8)
        #expect(style.tableCellPaddingVertical == 8)
        #expect(style.tableMinColumnWidth == 72)
        #expect(style.tableCornerRadius == 12)

        let expectedSizes: [CGFloat] = [21, 18.75, 16.5, 15, 13.8, 13.8]
        for (index, expected) in expectedSizes.enumerated() {
            let heading = style.heading(level: index + 1)
            #expect(close(heading.fontSize, expected), "h\(index + 1)")
            let expectedWeight: Font.Weight = index < 2 ? .bold : .semibold
            #expect(heading.weight == expectedWeight, "h\(index + 1)")
            #expect(heading.usesSecondaryColor == (index >= 4), "h\(index + 1)")
        }
    }

    @Test func documentPresetMatchesSpecification() {
        let style = MarkdownStyle.document
        #expect(style.bodyFontSize == 16)
        #expect((6...7).contains(style.lineSpacing))
        #expect(style.blockSpacing == 14)
        #expect(style.codeFontSize == 13)
        #expect(style.listItemSpacing == 5)
        #expect(style.tableCellPaddingHorizontal == 10)
        #expect(style.tableCellPaddingVertical == 10)
        #expect(style.tableMinColumnWidth == 88)
        #expect(style.tableCornerRadius == 14)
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

        let expectedSizes: [CGFloat] = [28, 23.2, 20, 17.6, 16, 16]
        for (index, expected) in expectedSizes.enumerated() {
            let heading = style.heading(level: index + 1)
            #expect(close(heading.fontSize, expected), "h\(index + 1)")
            let expectedWeight: Font.Weight = index < 2 ? .bold : .semibold
            #expect(heading.weight == expectedWeight, "h\(index + 1)")
            #expect(heading.usesSecondaryColor == (index >= 4), "h\(index + 1)")
        }
        #expect(style.headingTopSpacing > MarkdownStyle.compact.headingTopSpacing)
        #expect(style.headingBottomSpacing > MarkdownStyle.compact.headingBottomSpacing)
        #expect(style.lineSpacing > MarkdownStyle.compact.lineSpacing)
        #expect(style.blockSpacing > MarkdownStyle.compact.blockSpacing)
    }

    @Test func headingHierarchyNeverIncreasesWithLevel() {
        for style in [MarkdownStyle.compact, .document] {
            let sizes = style.headings.map(\.fontSize)
            for index in 0..<4 {
                #expect(sizes[index] > sizes[index + 1], "h\(index + 1) > h\(index + 2)")
            }
            // The specified ratios make h5 and h6 equal; the hierarchy never rises.
            #expect(sizes[4] >= sizes[5])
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
            #expect(heading.top > heading.bottom)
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
