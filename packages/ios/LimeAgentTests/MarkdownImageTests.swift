import Foundation
import SwiftUI
import Testing
import UIKit
@testable import LimeAgent

@MainActor
@Suite("Markdown images")
struct MarkdownImageTests {
    @Test func classifiesRemoteRelativeAndUnsupportedSources() {
        #expect(
            MarkdownImagePolicy.classify("https://example.com/pic.png?x=1")
                == .remote(URL(string: "https://example.com/pic.png?x=1")!)
        )
        #expect(
            MarkdownImagePolicy.classify("  http://example.com/a.png  ")
                == .remote(URL(string: "http://example.com/a.png")!)
        )
        #expect(MarkdownImagePolicy.classify("images/图 1.png") == .relative("images/图 1.png"))
        #expect(MarkdownImagePolicy.classify("./a.png") == .relative("./a.png"))
        #expect(MarkdownImagePolicy.classify("") == .unsupported)
        #expect(MarkdownImagePolicy.classify("file:///tmp/a.png") == .unsupported)
        #expect(MarkdownImagePolicy.classify("data:image/png;base64,AAAA") == .unsupported)
        #expect(MarkdownImagePolicy.classify("javascript:alert(1)") == .unsupported)
        #expect(MarkdownImagePolicy.classify("/absolute.png") == .unsupported)
        #expect(MarkdownImagePolicy.classify("//example.com/a.png") == .unsupported)
        #expect(MarkdownImagePolicy.classify("#fragment") == .unsupported)
        #expect(MarkdownImagePolicy.classify("?query=1") == .unsupported)
        #expect(MarkdownImagePolicy.classify("https:///missing-host.png") == .unsupported)
        #expect(MarkdownImagePolicy.classify("%ZZ.png") == .relative("%ZZ.png"))
    }

    @Test func fallbackTextKeepsOriginalAltAndUsesDefaultWhenEmpty() {
        #expect(MarkdownImagePolicy.fallbackText(alt: "架构图") == "架构图")
        #expect(MarkdownImagePolicy.fallbackText(alt: "  架构图  ") == "  架构图  ")
        #expect(MarkdownImagePolicy.fallbackText(alt: "") == "图片无法加载")
        #expect(MarkdownImagePolicy.fallbackText(alt: "   \n") == "图片无法加载")
        #expect(
            MarkdownImagePolicy.fallbackText(
                for: MarkdownImageContext(alt: "", source: "data:image/png;base64,AA")
            ) == "图片无法加载"
        )
    }

    @Test func inlineTextFlattensNestedFormattingAndBreaks() {
        let inlines: [MarkdownInline] = [
            .text("a"),
            .softBreak,
            .code("b"),
            .emphasis([.text("c")]),
            .strong([.text("d")]),
            .strikethrough([.text("e")]),
            .link(text: [.text("f")], destination: "https://example.com", title: nil),
            .image(alt: [.text("g")], source: "a.png", title: nil),
        ]
        #expect(MarkdownInlineText.plainText(for: inlines) == "a\nbcdefg")
    }

    @Test func segmenterExtractsImagesFromNestedFormattingAndLinks() {
        let image = MarkdownInline.image(
            alt: [.text("嵌套图")],
            source: "nested.png",
            title: "标题"
        )
        let inlines: [MarkdownInline] = [
            .text("前 "),
            .emphasis([.text("斜体"), image, .text("后")]),
            .link(
                text: [.text("链接"), image, .text("尾")],
                destination: "https://example.com",
                title: nil
            ),
        ]

        #expect(MarkdownInlineSegmenter.segments(from: inlines) == [
            .text([
                .text("前 "),
                .emphasis([.text("斜体")]),
            ]),
            .image(
                alt: [.text("嵌套图")],
                source: "nested.png",
                title: "标题",
                linkDestination: nil
            ),
            .text([
                .emphasis([.text("后")]),
                .link(text: [.text("链接")], destination: "https://example.com", title: nil),
            ]),
            .image(
                alt: [.text("嵌套图")],
                source: "nested.png",
                title: "标题",
                linkDestination: "https://example.com"
            ),
            .text([
                .link(text: [.text("尾")], destination: "https://example.com", title: nil),
            ]),
        ])
    }

    @Test func contextFlattensAltText() {
        let context = MarkdownImageContext(
            alt: [.strong([.text("图")]), .text(" 说明")],
            source: "images/a.png",
            title: "t"
        )
        #expect(context.alt == "图 说明")
        #expect(context.source == "images/a.png")
        #expect(context.title == "t")
        #expect(context.linkURL == nil)
        #expect(context.tapAction == .presentViewer)
    }

    @Test func linkedImageResolvesLinkDestinationInsteadOfViewer() {
        let destination = "https://example.com/docs"
        let context = MarkdownImageContext(
            alt: [.text("徽章")],
            source: "badge.png",
            title: nil,
            linkDestination: destination,
            resolveLink: { URL(string: $0) }
        )

        #expect(context.linkURL == URL(string: destination))
        #expect(context.tapAction == .openLink(URL(string: destination)!))
    }

    @Test func inlineRendererUsesReadableFallbackInsteadOfMarkdownSource() {
        let style = MarkdownInlineRenderer.Style(fontSize: 15)
        let withAlt = MarkdownInlineRenderer.attributedString(
            for: [.image(alt: [.text("示意图")], source: "data:image/png;base64,AA", title: nil)],
            style: style
        )
        #expect(String(withAlt.characters) == "示意图")

        let withoutAlt = MarkdownInlineRenderer.attributedString(
            for: [.image(alt: [], source: "file:///tmp/a.png", title: nil)],
            style: style
        )
        #expect(String(withoutAlt.characters) == "图片无法加载")
    }

    @Test func accessibilityAndLayoutTokensUseChineseLabelsAndBoundedHeight() {
        #expect(MarkdownImageAccessibility.imageLabel(alt: "架构图") == "图片：架构图")
        #expect(MarkdownImageAccessibility.imageLabel(alt: "  ") == "图片")
        #expect(MarkdownImageAccessibility.fullscreenLabel(alt: "架构图") == "图片预览：架构图")
        #expect(MarkdownImageAccessibility.fullscreenLabel(alt: "") == "图片预览")
        #expect(MarkdownImageAccessibility.closeLabel == "关闭图片预览")
        #expect(MarkdownImageAccessibility.resetZoomLabel == "查看原图")
        #expect(MarkdownImageAccessibility.retryLabel == "重试加载图片")
        #expect(MarkdownImageLayout.maxHeight == 320)
        #expect(MarkdownImageLayout.cornerRadius > 0)
        #expect(MarkdownImageLayout.placeholderMinHeight > 0)
    }
}

@MainActor
@Suite("Markdown image viewer")
struct MarkdownImageViewerModelTests {
    @Test func tappingLoadedImagePresentsFullscreenPayloadAndClosingDismisses() {
        let model = MarkdownImageViewerModel()
        #expect(model.presentedImage == nil)

        let payload = WorkspaceImagePayload.svg(Data("<svg/>".utf8))
        let context = MarkdownImageContext(
            alt: "架构图",
            source: "https://example.com/a.svg",
            title: "说明"
        )
        model.open(payload: payload, context: context)

        let presented = model.presentedImage
        #expect(presented != nil)
        #expect(presented?.context == context)
        if case .svg(let data) = presented?.payload {
            #expect(data == Data("<svg/>".utf8))
        } else {
            Issue.record("应展示 SVG payload")
        }

        model.close()
        #expect(model.presentedImage == nil)
    }

    @Test func chatMarkdownOptionsLoadImagesWithConnectionLoader() {
        let server = StubServer(outcome: .pending)
        let connection = ConnectionModel(
            serverAddress: "http://192.168.1.20:8787",
            token: "secret-token",
            session: server.makeSession()
        )
        let options = ChatView.markdownOptions(imageLoader: connection.remoteImageLoader)

        #expect(options.parseImages)
        #expect(options.assignHeadingAnchors == false)
        #expect(options.remoteImageLoader === connection.remoteImageLoader)
    }
}
