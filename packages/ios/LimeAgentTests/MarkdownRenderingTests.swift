import Foundation
import SwiftUI
import Testing
@testable import LimeAgent

@Suite("Markdown rendering paths")
struct MarkdownRenderingTests {
    @Test func surfacesMapToExpectedPresetsAndPalettes() {
        #expect(MarkdownSurface.chatAssistant.style == .compact)
        #expect(MarkdownSurface.chatAssistant.palette == .standard)
        #expect(MarkdownSurface.chatUser.style == .compact)
        #expect(MarkdownSurface.chatUser.palette == .userBubble)
        #expect(MarkdownSurface.workspaceDocument.style == .document)
        #expect(MarkdownSurface.workspaceDocument.palette == .standard)
    }

    @Test func chatAndWorkspaceViewsSelectTheDocumentedSurfaces() {
        #expect(ChatView.userMessageMarkdownSurface == .chatUser)
        #expect(ChatView.assistantMessageMarkdownSurface == .chatAssistant)
        #expect(WorkspaceMarkdownPreview.markdownSurface == .workspaceDocument)
    }

    @Test func markdownViewExposesSelectedStyleAndPalette() {
        let defaultView = MarkdownView(text: "# 标题")
        #expect(defaultView.surface == .chatAssistant)
        #expect(defaultView.style == .compact)
        #expect(defaultView.palette == .standard)

        let documentView = MarkdownView(text: "# 标题", surface: .workspaceDocument)
        #expect(documentView.style == .document)
        #expect(documentView.palette == .standard)

        let userView = MarkdownView(text: "**加粗**", surface: .chatUser)
        #expect(userView.style == .compact)
        #expect(userView.palette == .userBubble)
    }

    @Test func renderingMetricsSwitchBetweenCompactAndDocumentSurfaces() {
        let blocks: [MarkdownBlock] = [
            .paragraph([]),
            .heading(level: 1, content: []),
        ]
        let compact = MarkdownSurface.chatAssistant.style
        let document = MarkdownSurface.workspaceDocument.style

        #expect(document.heading(level: 1).fontSize > compact.heading(level: 1).fontSize)
        #expect(document.layouts(for: blocks)[1].top > compact.layouts(for: blocks)[1].top)
        #expect(document.codePaddingHorizontal > compact.codePaddingHorizontal)
        #expect(MarkdownSurface.chatUser.style == compact)
        #expect(MarkdownSurface.chatUser.palette == .userBubble)
    }

    @Test func parseCacheReusesBlocksRegardlessOfStylePreset() {
        let cache = MarkdownParseCache()
        let markdown = "# 标题\n\n- 项目\n\n```swift\nlet x = 1\n```"
        let first = cache.blocks(for: markdown)

        let compact = MarkdownStyle.compact
        let document = MarkdownStyle.document
        #expect(compact != document)
        #expect(cache.blocks(for: markdown) == first)
        #expect(cache.blocks(for: markdown, parseImages: false) == first)
    }

    @Test func inlineRendererPreservesLinkRoutingUnderlineAndCodeTokens() throws {
        var resolvedDestinations: [String] = []
        let palette = MarkdownColorPalette.standard
        let style = MarkdownInlineRenderer.Style(
            fontSize: 15,
            color: palette.bodyText,
            strongColor: palette.strongText,
            linkColor: palette.link,
            inlineCodeFontSize: 14.4,
            codeForeground: palette.inlineCodeText,
            codeBackground: palette.inlineCodeBackground,
            resolveLink: { destination in
                resolvedDestinations.append(destination)
                return URL(string: destination)
            }
        )

        let attributed = MarkdownInlineRenderer.attributedString(
            for: [
                .strong([.text("加粗")]),
                .text(" "),
                .link(text: [.text("文档")], destination: "docs/readme.md"),
                .text(" "),
                .code("value"),
            ],
            style: style
        )

        #expect(resolvedDestinations == ["docs/readme.md"])
        let linkRun = try #require(attributed.runs.first { $0.link != nil })
        #expect(linkRun.link == URL(string: "docs/readme.md"))
        #expect(linkRun.underlineStyle != nil)
    }
}
