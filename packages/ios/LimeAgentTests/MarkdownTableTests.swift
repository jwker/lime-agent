import Foundation
import Testing
import UIKit
@testable import LimeAgent

@Suite("Markdown tables")
struct MarkdownTableTests {
    @Test func gridNormalizesColumnsToWidestRowHeaderOrAlignment() {
        let table = MarkdownTable(
            alignments: [.left, .center],
            header: [[.text("A")], [.text("B")]],
            rows: [
                [[.text("1")], [.text("2")], [.strong([.text("3")])]],
                [[.text("4")]],
            ]
        )
        let grid = MarkdownTableGrid(table: table)

        #expect(grid.columnCount == 3)
        #expect(grid.alignments == [.left, .center, nil])
        #expect(grid.header.count == 3)
        #expect(grid.header[2].isEmpty)
        #expect(grid.rows[0][2] == [.strong([.text("3")])])
        #expect(grid.rows[1][0] == [.text("4")])
        #expect(grid.rows[1][1].isEmpty)
        #expect(grid.rows[1][2].isEmpty)
    }

    @Test func gridColumnCountIncludesAlignmentOnlyColumns() {
        let table = MarkdownTable(
            alignments: [.right, .left, .center],
            header: [[.text("A")]],
            rows: []
        )
        let grid = MarkdownTableGrid(table: table)

        #expect(grid.columnCount == 3)
        #expect(grid.header.map(MarkdownInlineText.plainText(for:)) == ["A", "", ""])
    }

    @Test func gridPreservesPerCellInlineMarkdownAndAlignmentLookup() {
        let table = MarkdownTable(
            alignments: [.left, .center, .right, nil],
            header: [[.text("左")], [.text("中")], [.text("右")], [.text("默认")]],
            rows: [[
                [.emphasis([.text("斜")])],
                [.code("code")],
                [.link(text: [.text("链接")], destination: "https://example.com", title: nil)],
                [.text("文本")],
            ]]
        )
        let grid = MarkdownTableGrid(table: table)

        #expect(grid.alignment(forColumn: 0) == .left)
        #expect(grid.alignment(forColumn: 1) == .center)
        #expect(grid.alignment(forColumn: 2) == .right)
        #expect(grid.alignment(forColumn: 3) == nil)
        #expect(grid.alignment(forColumn: 99) == nil)
        #expect(grid.header[0] == [.text("左")])
        #expect(grid.rows[0][0] == [.emphasis([.text("斜")])])
        #expect(grid.rows[0][1] == [.code("code")])
        #expect(
            grid.rows[0][2]
                == [.link(text: [.text("链接")], destination: "https://example.com", title: nil)]
        )
    }

    @Test func tableAlignmentsMapToInlineFlowAlignment() {
        #expect(MarkdownTableAlignment.left.inlineAlignment == .leading)
        #expect(MarkdownTableAlignment.center.inlineAlignment == .center)
        #expect(MarkdownTableAlignment.right.inlineAlignment == .trailing)
        #expect(MarkdownInlineAlignment.leading.frameAlignment == .leading)
        #expect(MarkdownInlineAlignment.center.frameAlignment == .center)
        #expect(MarkdownInlineAlignment.trailing.frameAlignment == .trailing)
    }

    @Test func parsedTableAlignmentsFeedGrid() throws {
        let blocks = MarkdownParser.parse(
            """
            | 左 | 中 | 右 | 默认 |
            | :--- | :---: | ---: | --- |
            | a | **b** | `c` | [d](docs/d.md) |
            """
        )
        let table: MarkdownTable = try #require({
            if case .table(let table) = blocks.first { return table }
            return nil
        }())
        let grid = MarkdownTableGrid(table: table)

        #expect(grid.columnCount == 4)
        #expect(grid.alignments == [.left, .center, .right, nil])
        #expect(grid.rows.count == 1)
        #expect(grid.rows[0][1] == [.strong([.text("b")])])
        #expect(grid.rows[0][2] == [.code("c")])
        #expect(grid.rows[0][3] == [.link(text: [.text("d")], destination: "docs/d.md", title: nil)])
    }

    @Test func columnSizingEnforcesMinimumWidthAndFillsAvailableWidth() {
        let minimum = MarkdownTableColumnSizing.widths(
            intrinsic: [40, 60],
            minimum: 72,
            availableWidth: 0
        )
        #expect(minimum == [72, 72])

        let overflowing = MarkdownTableColumnSizing.widths(
            intrinsic: [200, 120],
            minimum: 72,
            availableWidth: 240
        )
        #expect(overflowing == [200, 120])

        let filled = MarkdownTableColumnSizing.widths(
            intrinsic: [100, 50, 80],
            minimum: 72,
            availableWidth: 300
        )
        #expect(filled == [116, 88, 96])
        #expect(filled.reduce(0, +) == 300)

        let invalid = MarkdownTableColumnSizing.widths(
            intrinsic: [.infinity, .nan, 10],
            minimum: 72,
            availableWidth: .infinity
        )
        #expect(invalid == [72, 72, 72])
        #expect(MarkdownTableColumnSizing.widths(
            intrinsic: [],
            minimum: 72,
            availableWidth: 300
        ) == [])
    }
}

@MainActor
@Suite("Markdown code blocks")
struct MarkdownCodeBlockTests {
    @Test func presentationDefaultsLanguageToTextAndKeepsCopyText() {
        let plain = MarkdownCodeBlock(language: nil, code: "let x = 1")
        let presentation = MarkdownCodeBlockPresentation(plain)
        #expect(presentation.languageLabel == "text")
        #expect(presentation.copyText == "let x = 1")

        let empty = MarkdownCodeBlock(language: "   ", code: "")
        #expect(MarkdownCodeBlockPresentation(empty).languageLabel == "text")

        let information = MarkdownCodeBlock(language: "swift title=demo", code: "print(1)")
        let labeled = MarkdownCodeBlockPresentation(information)
        #expect(labeled.languageLabel == "swift")
        #expect(labeled.copyText == "print(1)")
    }

    @Test func feedbackConstantsMatchCopyInteraction() {
        #expect(MarkdownCodeBlockCopyFeedback.resetDelay == .seconds(1.5))
        #expect(MarkdownCodeBlockCopyFeedback.idleTitle == "复制")
        #expect(MarkdownCodeBlockCopyFeedback.copiedTitle == "已复制")
        #expect(MarkdownCodeBlockCopyFeedback.idleAccessibilityLabel == "复制代码")
        #expect(MarkdownCodeBlockCopyFeedback.copiedAccessibilityLabel == "已复制")
        #expect(MarkdownCodeBlockCopyFeedback.announcement == "已复制")
    }

    @Test func indentedCodeBlockUsesTextLabelAndCopiesCode() throws {
        let blocks = MarkdownParser.parse("    let x = 1\n    print(x)\n")
        let block = try #require({
            if case .codeBlock(let block) = blocks.first { return block }
            return nil
        }())
        let presentation = MarkdownCodeBlockPresentation(block)

        #expect(presentation.languageLabel == "text")
        #expect(presentation.copyText == "let x = 1\nprint(x)")

        let pasteboard = try #require(UIPasteboard(
            name: UIPasteboard.Name("markdown-code-\(UUID().uuidString)"),
            create: true
        ))
        MarkdownCodeBlockCopy.copy(presentation, to: pasteboard)
        #expect(pasteboard.string == "let x = 1\nprint(x)")
    }

    @Test func unclosedFencedCodeBlockRetainsLanguageAndCopiesCode() throws {
        let blocks = MarkdownParser.parse("```swift\nlet value = 1")
        let block = try #require({
            if case .codeBlock(let block) = blocks.first { return block }
            return nil
        }())
        let presentation = MarkdownCodeBlockPresentation(block)

        #expect(presentation.languageLabel == "swift")
        #expect(presentation.copyText == "let value = 1")

        let pasteboard = try #require(UIPasteboard(
            name: UIPasteboard.Name("markdown-code-\(UUID().uuidString)"),
            create: true
        ))
        MarkdownCodeBlockCopy.copy(presentation, to: pasteboard)
        #expect(pasteboard.string == "let value = 1")
    }
}
