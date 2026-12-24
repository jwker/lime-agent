import Foundation
import Testing
@testable import LimeAgent

@Suite("Markdown heading anchors")
struct MarkdownAnchorTests {
    @Test func slugifyMatchesWebRulesForEnglishAndUnicode() {
        #expect(MarkdownHeadingSlugger.slugify("  Hello, World!  ") == "hello-world")
        #expect(MarkdownHeadingSlugger.slugify("Hello   World") == "hello-world")
        #expect(MarkdownHeadingSlugger.slugify("foo_bar-baz") == "foo_bar-baz")
        #expect(MarkdownHeadingSlugger.slugify("C++ & Swift!") == "c-swift")
        #expect(MarkdownHeadingSlugger.slugify("---___") == "___")
        #expect(MarkdownHeadingSlugger.slugify("中文 标题") == "中文-标题")
        #expect(MarkdownHeadingSlugger.slugify("API 文档：快速开始") == "api-文档快速开始")
        #expect(MarkdownHeadingSlugger.slugify("Über Café") == "über-café")
        #expect(MarkdownHeadingSlugger.slugify("第 2 节") == "第-2-节")
        #expect(MarkdownHeadingSlugger.slugify("!!!") == "")
    }

    @Test func duplicateHeadingSlugsUseWebSuffixSequence() {
        let blocks: [MarkdownBlock] = [
            .heading(level: 2, content: [.text("小节")]),
            .paragraph([.text("正文")]),
            .heading(level: 2, content: [.text("Another")]),
            .heading(level: 2, content: [.text("小节")]),
            .heading(level: 2, content: [.text("小节")]),
            .heading(level: 2, content: [.text("!!!")]),
        ]
        let assignments = MarkdownHeadingSlugger.headingSlugsInOrder(for: blocks)

        #expect(assignments.map(\.slug) == ["小节", "another", "小节-1", "小节-2"])
        #expect(assignments.map(\.path) == [
            MarkdownBlockPath.root.appending(.block(0)),
            MarkdownBlockPath.root.appending(.block(2)),
            MarkdownBlockPath.root.appending(.block(3)),
            MarkdownBlockPath.root.appending(.block(4)),
        ])
        #expect(MarkdownHeadingSlugger.headingSlugs(for: blocks)[
            MarkdownBlockPath.root.appending(.block(4))
        ] == "小节-2")
    }

    @Test func nestedHeadingsUseBlockquoteAndListItemPaths() {
        let blocks: [MarkdownBlock] = [
            .heading(level: 1, content: [.text("标题")]),
            .blockquote([
                .heading(level: 2, content: [.text("引用 标题")]),
            ]),
            .list(MarkdownList(kind: .unordered, items: [
                MarkdownListItem(
                    content: [.text("项目")],
                    children: [
                        .heading(level: 3, content: [.text("子标题")]),
                    ]
                ),
            ])),
        ]
        let slugs = MarkdownHeadingSlugger.headingSlugs(for: blocks)

        #expect(slugs[
            MarkdownBlockPath.root.appending(.block(0))
        ] == "标题")
        #expect(slugs[
            MarkdownBlockPath.root
                .appending(.block(1))
                .appending(.blockquote)
                .appending(.block(0))
        ] == "引用-标题")
        #expect(slugs[
            MarkdownBlockPath.root
                .appending(.block(2))
                .appending(.listItem(0))
                .appending(.block(0))
        ] == "子标题")
    }

    @Test func nestedHeadingsParsedFromMarkdownMatchViewPaths() {
        let blocks = MarkdownParser.parse(
            """
            # 标题

            > ## 小节

            - 项目
              ## 子标题
            """
        )
        let slugs = MarkdownHeadingSlugger.headingSlugs(for: blocks)

        #expect(slugs.count == 3)
        #expect(slugs[MarkdownBlockPath.root.appending(.block(0))] == "标题")
        #expect(
            slugs[
                MarkdownBlockPath.root
                    .appending(.block(1))
                    .appending(.blockquote)
                    .appending(.block(0))
            ] == "小节"
        )
        #expect(
            slugs[
                MarkdownBlockPath.root
                    .appending(.block(2))
                    .appending(.listItem(0))
                    .appending(.block(0))
            ] == "子标题"
        )
    }

    @Test func resolveAnchorMatchesExactThenCaseInsensitiveSlug() {
        let blocks: [MarkdownBlock] = [
            .heading(level: 2, content: [.text("小节")]),
            .heading(level: 2, content: [.text("小节")]),
            .heading(level: 2, content: [.text("API 文档")]),
        ]

        #expect(MarkdownHeadingSlugger.resolveAnchor("小节", in: blocks) == "小节")
        #expect(MarkdownHeadingSlugger.resolveAnchor("小节-1", in: blocks) == "小节-1")
        #expect(MarkdownHeadingSlugger.resolveAnchor("API-文档", in: blocks) == "api-文档")
        #expect(MarkdownHeadingSlugger.resolveAnchor("api-文档", in: blocks) == "api-文档")
        #expect(MarkdownHeadingSlugger.resolveAnchor("缺失", in: blocks) == nil)
    }

    @Test func outlineListsNonEmptyHeadingsWithRenderedAnchorIDs() {
        let blocks = MarkdownParser.parse(
            """
            # 指南

            ## **小节**

            # 指南

            > ### 引用

            - 项目
              #### 子标题

            # !!!
            """
        )

        #expect(MarkdownHeadingSlugger.outline(for: blocks) == [
            MarkdownOutlineEntry(id: "指南", level: 1, text: "指南"),
            MarkdownOutlineEntry(id: "小节", level: 2, text: "小节"),
            MarkdownOutlineEntry(id: "指南-1", level: 1, text: "指南"),
            MarkdownOutlineEntry(id: "引用", level: 3, text: "引用"),
            MarkdownOutlineEntry(id: "子标题", level: 4, text: "子标题"),
        ])
        #expect(MarkdownHeadingSlugger.outline(in: "# !!!\n\n正文").isEmpty)
    }

    @Test func outlineTextStripsInlineFormattingAndCodeMatchesWebSlug() {
        let outline = MarkdownHeadingSlugger.outline(
            in: "## 使用 `code` 和 [链接](docs/a.md)"
        )

        #expect(outline == [
            MarkdownOutlineEntry(
                id: "使用-code-和-链接",
                level: 2,
                text: "使用 code 和 链接"
            ),
        ])
    }

    @Test func outlineActivationHighlightsCurrentSectionAndNeverRetainsMissingID() {
        let entries = [
            MarkdownOutlineEntry(id: "概览", level: 1, text: "概览"),
            MarkdownOutlineEntry(id: "第一节", level: 2, text: "第一节"),
            MarkdownOutlineEntry(id: "第二节", level: 2, text: "第二节"),
        ]
        let frames: [String: Double] = [
            "概览": 20,
            "第一节": 400,
            "第二节": 900,
        ]

        #expect(MarkdownOutlineActivation.activeID(
            entries: entries,
            headingMinY: frames,
            scrollProgress: 0
        ) == "概览")
        #expect(MarkdownOutlineActivation.activeID(
            entries: entries,
            headingMinY: frames,
            scrollProgress: 384
        ) == "第一节")
        #expect(MarkdownOutlineActivation.activeID(
            entries: entries,
            headingMinY: frames,
            scrollProgress: 884
        ) == "第二节")
        #expect(MarkdownOutlineActivation.activeID(
            entries: [],
            headingMinY: frames,
            scrollProgress: 0
        ) == nil)

        let refreshed = [
            MarkdownOutlineEntry(id: "概览", level: 1, text: "概览"),
            MarkdownOutlineEntry(id: "第二节", level: 2, text: "第二节"),
        ]
        #expect(MarkdownOutlineActivation.activeID(
            entries: refreshed,
            headingMinY: ["概览": 20, "第二节": 500],
            scrollProgress: 0
        ) == "概览")
    }
}
