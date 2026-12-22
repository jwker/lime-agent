import Foundation
import Testing
@testable import LimeAgent

@Suite("Workspace markdown")
struct WorkspaceMarkdownTests {
    @Test func parserAlwaysRetainsImagesAndTables() {
        let markdown = """
        ![图](images/pic.png) 和 [链接](docs/readme.md)

        <script>alert(1)</script>

        | a | b |
        | - | - |
        """

        let expected: [MarkdownBlock] = [
            .paragraph([
                .image(alt: [.text("图")], source: "images/pic.png", title: nil),
                .text(" 和 "),
                .link(text: [.text("链接")], destination: "docs/readme.md", title: nil),
            ]),
            .paragraph([.text("<script>alert(1)</script>")]),
            .table(MarkdownTable(
                alignments: [nil, nil],
                header: [[.text("a")], [.text("b")]],
                rows: []
            )),
        ]

        #expect(MarkdownParser.parse(markdown) == expected)
        #expect(MarkdownParser.parse(markdown, parseImages: true) == expected)
    }

    @Test func parserFallbackKeepsUnsupportedMarkdownReadable() {
        let markdown = """
        - [ ] 未完成任务
        - [x] 已完成任务

        [^1]: 脚注内容
        """

        #expect(MarkdownParser.parse(markdown, parseImages: true) == [
            .list(MarkdownList(kind: .unordered, items: [
                MarkdownListItem(content: [.text("[ ] 未完成任务")], children: []),
                MarkdownListItem(content: [.text("[x] 已完成任务")], children: []),
            ])),
            .paragraph([.text("[^1]: 脚注内容")]),
        ])
    }

    @Test func resolvesRelativeImageSourcesAndEncodesPreviewURLs() {
        let agentId = "demo agent/1"
        let image = WorkspaceMarkdownResolver.resolveImage(
            baseFilePath: "docs/guide.md",
            source: "./images/图 1.png?raw=1#frag",
            agentId: agentId
        )
        #expect(image == WorkspaceMarkdownImage(
            path: "docs/images/图 1.png",
            previewUrl: "/api/agents/demo%20agent%2F1/workspace/preview/docs/images/%E5%9B%BE%201.png"
        ))

        let parentImage = WorkspaceMarkdownResolver.resolveImage(
            baseFilePath: "docs/sub/guide.md",
            source: "../assets/%E5%9B%BE.png",
            agentId: "demo"
        )
        #expect(parentImage == WorkspaceMarkdownImage(
            path: "docs/assets/图.png",
            previewUrl: "/api/agents/demo/workspace/preview/docs/assets/%E5%9B%BE.png"
        ))

        let rootImage = WorkspaceMarkdownResolver.resolveImage(
            baseFilePath: "readme.md",
            source: "./pic.png",
            agentId: "demo"
        )
        #expect(rootImage == WorkspaceMarkdownImage(
            path: "pic.png",
            previewUrl: "/api/agents/demo/workspace/preview/pic.png"
        ))

        let rejectedSources = [
            "",
            "https://example.com/a.png",
            "http://example.com/a.png",
            "//example.com/a.png",
            "/abs/pic.png",
            "../../outside.png",
            "?raw=1",
            "%ZZ.png",
        ]
        for source in rejectedSources {
            #expect(
                WorkspaceMarkdownResolver.resolveImage(
                    baseFilePath: "docs/guide.md",
                    source: source,
                    agentId: "demo"
                ) == nil,
                "应拒绝图片地址 \(source)"
            )
        }
    }

    @Test func resolvesRelativeFileLinksAndClassifiesExternalLinks() {
        #expect(WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: "docs/guide.md",
            destination: "notes/other%20file.md#part"
        ) == .workspace(path: "docs/notes/other file.md"))

        #expect(WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: "docs/sub/guide.md",
            destination: "../../README.md"
        ) == .workspace(path: "README.md"))

        #expect(WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: "readme.md",
            destination: "guide/../docs/%E6%8C%87%E5%8D%97.md"
        ) == .workspace(path: "docs/指南.md"))

        #expect(WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: "docs/guide.md",
            destination: "https://example.com/a?x=1"
        ) == .external(URL(string: "https://example.com/a?x=1")!))

        #expect(WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: "docs/guide.md",
            destination: "http://example.com/docs"
        ) == .external(URL(string: "http://example.com/docs")!))

        for destination in [
            "",
            "#",
            "?query=1",
            "/absolute.md",
            "//example.com/a.md",
            "mailto:user@example.com",
            "javascript:alert(1)",
            "../../../outside.md",
            "%ZZ.md",
        ] {
            #expect(
                WorkspaceMarkdownResolver.resolveLink(
                    baseFilePath: "docs/guide.md",
                    destination: destination
                ) == .unhandled,
                "不应打开链接 \(destination)"
            )
        }
    }

    @Test func resolvesAnchorLinksAndDecodesPercentEncoding() {
        #expect(WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: "docs/guide.md",
            destination: "#heading"
        ) == .anchor(id: "heading"))

        #expect(WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: "docs/guide.md",
            destination: "#小节-1"
        ) == .anchor(id: "小节-1"))

        #expect(WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: "docs/guide.md",
            destination: "#%E5%B0%8F%E8%8A%82-1"
        ) == .anchor(id: "小节-1"))

        #expect(WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: "docs/guide.md",
            destination: "#%ZZ"
        ) == .anchor(id: "%ZZ"))
    }

    @Test func collectsUniqueResolvedImageTargetsInDocumentOrder() {
        let markdown = """
        ![a](images/a.png)

        ![b](../b.png)

        > ![c](./images/a.png)

        - ![d](images/d.png)
        """

        let targets = WorkspaceMarkdownResolver.imageTargets(
            in: markdown,
            baseFilePath: "docs/guide.md",
            agentId: "demo"
        )
        #expect(targets == [
            WorkspaceMarkdownImage(
                path: "docs/images/a.png",
                previewUrl: "/api/agents/demo/workspace/preview/docs/images/a.png"
            ),
            WorkspaceMarkdownImage(
                path: "b.png",
                previewUrl: "/api/agents/demo/workspace/preview/b.png"
            ),
            WorkspaceMarkdownImage(
                path: "docs/images/d.png",
                previewUrl: "/api/agents/demo/workspace/preview/docs/images/d.png"
            ),
        ])
    }

    @Test func parsedDestinationsResolveWorkspaceImagesAndLinksAfterEncoding() {
        let markdown = """
        ![图](<images/图 1.png>)

        [指南](<指南 1.md>)
        """

        #expect(WorkspaceMarkdownResolver.imageTargets(
            in: markdown,
            baseFilePath: "docs/guide.md",
            agentId: "demo"
        ) == [
            WorkspaceMarkdownImage(
                path: "docs/images/图 1.png",
                previewUrl: "/api/agents/demo/workspace/preview/docs/images/%E5%9B%BE%201.png"
            ),
        ])
        guard case .paragraph(let inlines) = MarkdownParser.parse(markdown).last,
              case .link(_, let destination, _)? = inlines.last
        else {
            Issue.record("应解析出链接节点")
            return
        }
        #expect(WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: "docs/guide.md",
            destination: destination
        ) == .workspace(path: "docs/指南 1.md"))
    }

    @Test func nestedImagesAreParsedAndCollectedAsTargets() {
        let markdown = "[![badge](badge.svg)](https://example.com) 和 **![x](a.png)**"

        #expect(MarkdownParser.parse(markdown, parseImages: true) == [
            .paragraph([
                .link(
                    text: [.image(alt: [.text("badge")], source: "badge.svg", title: nil)],
                    destination: "https://example.com",
                    title: nil
                ),
                .text(" 和 "),
                .strong([.image(alt: [.text("x")], source: "a.png", title: nil)]),
            ]),
        ])
        #expect(WorkspaceMarkdownResolver.imageTargets(
            in: markdown,
            baseFilePath: "docs/guide.md",
            agentId: "demo"
        ) == [
            WorkspaceMarkdownImage(
                path: "docs/badge.svg",
                previewUrl: "/api/agents/demo/workspace/preview/docs/badge.svg"
            ),
            WorkspaceMarkdownImage(
                path: "docs/a.png",
                previewUrl: "/api/agents/demo/workspace/preview/docs/a.png"
            ),
        ])
    }

    @Test func collectsNestedImagesAcrossListsQuotesTablesAndFormatting() {
        let markdown = """
        - 项目 ![list](images/list.png)
          - 子项 ![nested](images/nested.png)

        > 引用 ![quote](images/quote.png)

        | 列 |
        | --- |
        | ![cell](images/cell.png) |

        ***![strike](images/strike.png)***
        """

        let targets = WorkspaceMarkdownResolver.imageTargets(
            in: markdown,
            baseFilePath: "docs/guide.md",
            agentId: "demo"
        )
        #expect(targets.map(\.path) == [
            "docs/images/list.png",
            "docs/images/nested.png",
            "docs/images/quote.png",
            "docs/images/cell.png",
            "docs/images/strike.png",
        ])
    }

    @Test func workspaceLinkURLRoundTripsPathAndRejectsOtherURLs() throws {
        let path = "docs/指南 & notes.md"
        let url = try #require(WorkspaceMarkdownURL.fileURL(path: path))
        #expect(WorkspaceMarkdownURL.filePath(from: url) == path)
        #expect(WorkspaceMarkdownURL.filePath(from: URL(string: "https://example.com")!) == nil)
        #expect(WorkspaceMarkdownURL.filePath(from: URL(string: "lime-workspace://file")!) == nil)

        let anchorURL = try #require(WorkspaceMarkdownURL.anchorURL(id: "小节-1"))
        #expect(WorkspaceMarkdownURL.anchorId(from: anchorURL) == "小节-1")
        #expect(WorkspaceMarkdownURL.anchorId(from: URL(string: "https://example.com")!) == nil)
        #expect(WorkspaceMarkdownURL.anchorId(from: URL(string: "lime-workspace://anchor")!) == nil)
        #expect(WorkspaceMarkdownURL.anchorId(from: url) == nil)
    }

    @Test func navigationMapsResolvedLinksToFileAnchorAndExternalActions() throws {
        let fileURL = try #require(WorkspaceMarkdownNavigation.url(
            baseFilePath: "docs/guide.md",
            destination: "notes/%E6%8C%87%E5%8D%97.md#part"
        ))
        #expect(WorkspaceMarkdownNavigation.action(for: fileURL) == .openFile(path: "docs/notes/指南.md"))

        let anchorURL = try #require(WorkspaceMarkdownNavigation.url(
            baseFilePath: "docs/guide.md",
            destination: "#%E5%B0%8F%E8%8A%82-1"
        ))
        #expect(WorkspaceMarkdownNavigation.action(for: anchorURL) == .scrollToAnchor(id: "小节-1"))

        #expect(WorkspaceMarkdownNavigation.url(
            baseFilePath: "docs/guide.md",
            destination: "#"
        ) == nil)

        let externalURL = try #require(URL(string: "https://example.com/a?x=1"))
        #expect(WorkspaceMarkdownNavigation.url(
            baseFilePath: "docs/guide.md",
            destination: "https://example.com/a?x=1"
        ) == externalURL)
        #expect(WorkspaceMarkdownNavigation.action(for: externalURL) == .openExternal(externalURL))

        #expect(WorkspaceMarkdownNavigation.url(
            baseFilePath: "docs/guide.md",
            destination: "mailto:user@example.com"
        ) == nil)
        #expect(WorkspaceMarkdownNavigation.action(
            for: URL(string: "mailto:user@example.com")!
        ) == .ignore)
    }

    @Test func anchorNavigationResolvesDuplicateSlugsAndInvokesScrollCallback() {
        let markdown = """
        # 标题

        ## 标题

        ## 指南
        """
        var scrolled: [String] = []
        #expect(WorkspaceMarkdownAnchorNavigation.scrollToAnchor(
            anchorID: "标题-1",
            in: markdown
        ) { scrolled.append($0) })
        #expect(WorkspaceMarkdownAnchorNavigation.scrollToAnchor(
            anchorID: "指南",
            in: markdown
        ) { scrolled.append($0) })
        #expect(scrolled == ["标题-1", "指南"])

        var unexpected = false
        #expect(!WorkspaceMarkdownAnchorNavigation.scrollToAnchor(
            anchorID: "不存在",
            in: markdown
        ) { _ in unexpected = true })
        #expect(!unexpected)
    }
}
