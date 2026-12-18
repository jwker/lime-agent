import Foundation
import Testing
@testable import LimeAgent

@Suite("Workspace markdown")
struct WorkspaceMarkdownTests {
    @Test func parserParsesImagesOnlyWhenEnabled() {
        let markdown = """
        ![图](images/pic.png) 和 [链接](docs/readme.md)

        <script>alert(1)</script>

        | a | b |
        | - | - |
        """

        #expect(MarkdownParser.parse(markdown) == [
            .paragraph([.text("![图](images/pic.png) 和 "), .link(text: [.text("链接")], destination: "docs/readme.md")]),
            .paragraph([.text("<script>alert(1)</script>")]),
            .paragraph([.text("| a | b |"), .softBreak, .text("| - | - |")]),
        ])

        #expect(MarkdownParser.parse(markdown, parseImages: true) == [
            .paragraph([
                .image(alt: [.text("图")], source: "images/pic.png"),
                .text(" 和 "),
                .link(text: [.text("链接")], destination: "docs/readme.md"),
            ]),
            .paragraph([.text("<script>alert(1)</script>")]),
            .paragraph([.text("| a | b |"), .softBreak, .text("| - | - |")]),
        ])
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
            "#heading",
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

    @Test func nestedImagesRemainReadableTextAndAreNotFetched() {
        let markdown = "[![badge](badge.svg)](https://example.com) 和 **![x](a.png)**"

        #expect(MarkdownParser.parse(markdown, parseImages: true) == [
            .paragraph([
                .link(
                    text: [.image(alt: [.text("badge")], source: "badge.svg")],
                    destination: "https://example.com"
                ),
                .text(" 和 "),
                .strong([.image(alt: [.text("x")], source: "a.png")]),
            ]),
        ])
        #expect(WorkspaceMarkdownResolver.imageTargets(
            in: markdown,
            baseFilePath: "docs/guide.md",
            agentId: "demo"
        ).isEmpty)
    }

    @Test func workspaceLinkURLRoundTripsPathAndRejectsOtherURLs() throws {
        let path = "docs/指南 & notes.md"
        let url = try #require(WorkspaceMarkdownURL.fileURL(path: path))
        #expect(WorkspaceMarkdownURL.filePath(from: url) == path)
        #expect(WorkspaceMarkdownURL.filePath(from: URL(string: "https://example.com")!) == nil)
        #expect(WorkspaceMarkdownURL.filePath(from: URL(string: "lime-workspace://file")!) == nil)
    }

    @Test func navigationMapsResolvedLinksToFileAndExternalActions() throws {
        let fileURL = try #require(WorkspaceMarkdownNavigation.url(
            baseFilePath: "docs/guide.md",
            destination: "notes/%E6%8C%87%E5%8D%97.md#part"
        ))
        #expect(WorkspaceMarkdownNavigation.action(for: fileURL) == .openFile(path: "docs/notes/指南.md"))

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
}
