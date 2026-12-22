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
}
