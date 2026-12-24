import SwiftUI
import UIKit

struct MarkdownRenderOptions {
    var parseImages = false
    var assignHeadingAnchors = false
    var headingFrameCoordinateSpace: String?
    var remoteImageLoader: RemoteImageLoader?
    var resolveLink: (String) -> URL? = { MarkdownLinkPolicy.externalURL(for: $0) }
    var imageBuilder: ((MarkdownImageContext) -> AnyView)?
    var onOpenURL: ((URL) -> Bool)?
}

struct MarkdownHeadingFramesPreferenceKey: PreferenceKey {
    static var defaultValue: [String: Double] { [:] }

    static func reduce(
        value: inout [String: Double],
        nextValue: () -> [String: Double]
    ) {
        value.merge(nextValue(), uniquingKeysWith: { _, new in new })
    }
}

struct MarkdownView: View {
    let text: String
    let surface: MarkdownSurface
    let style: MarkdownStyle
    let palette: MarkdownColorPalette
    let options: MarkdownRenderOptions

    @State private var cache = MarkdownParseCache()
    @ScaledMetric(relativeTo: .body) private var scaledBodyFontSize: CGFloat = 15

    init(text: String) {
        self.init(text: text, surface: .chatAssistant, options: MarkdownRenderOptions())
    }

    init(text: String, options: MarkdownRenderOptions) {
        self.init(text: text, surface: .chatAssistant, options: options)
    }

    init(
        text: String,
        surface: MarkdownSurface,
        options: MarkdownRenderOptions = MarkdownRenderOptions()
    ) {
        let style = surface.style
        self.text = text
        self.surface = surface
        self.style = style
        self.palette = surface.palette
        self.options = options
        _scaledBodyFontSize = ScaledMetric(
            wrappedValue: style.bodyFontSize,
            relativeTo: .body
        )
    }

    var body: some View {
        let scale = scaledBodyFontSize / style.bodyFontSize
        let blocks = cache.blocks(for: text, parseImages: options.parseImages)
        let headingSlugs = options.assignHeadingAnchors
            ? MarkdownHeadingSlugger.headingSlugs(for: blocks)
            : [:]
        MarkdownBlocksView(
            blocks: blocks,
            basePath: .root,
            headingSlugs: headingSlugs,
            options: options,
            style: style.scaled(by: scale),
            palette: palette,
            tones: .standard(palette)
        )
        .frame(maxWidth: .infinity, alignment: .leading)
        .textSelection(.enabled)
        .environment(\.openURL, OpenURLAction { url in
            if let onOpenURL = options.onOpenURL {
                return onOpenURL(url) ? .handled : .discarded
            }
            guard MarkdownLinkPolicy.isAllowed(url) else { return .discarded }
            Task { @MainActor in
                UIApplication.shared.open(url, options: [:], completionHandler: nil)
            }
            return .handled
        })
    }
}

final class MarkdownParseCache {
    private var cachedText: String?
    private var cachedParseImages = false
    private var cachedBlocks: [MarkdownBlock] = []

    func blocks(for text: String, parseImages: Bool = false) -> [MarkdownBlock] {
        if let cachedText, cachedText == text, cachedParseImages == parseImages {
            return cachedBlocks
        }
        let blocks = MarkdownParser.parse(text, parseImages: parseImages)
        cachedText = text
        cachedParseImages = parseImages
        cachedBlocks = blocks
        return blocks
    }
}

private struct MarkdownBlocksView: View {
    let blocks: [MarkdownBlock]
    let basePath: MarkdownBlockPath
    let headingSlugs: [MarkdownBlockPath: String]
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette
    let tones: MarkdownTextTones

    var body: some View {
        let layouts = style.layouts(for: blocks)
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in
                MarkdownBlockView(
                    block: block,
                    path: basePath.appending(.block(index)),
                    headingSlugs: headingSlugs,
                    options: options,
                    style: style,
                    palette: palette,
                    tones: tones,
                    layout: layouts[index]
                )
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct MarkdownBlockView: View {
    let block: MarkdownBlock
    let path: MarkdownBlockPath
    let headingSlugs: [MarkdownBlockPath: String]
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette
    let tones: MarkdownTextTones
    let layout: MarkdownBlockLayout

    var body: some View {
        content
            .padding(.top, layout.top)
            .padding(.bottom, layout.bottom)
    }

    @ViewBuilder
    private var content: some View {
        switch block {
        case .heading(let level, let inline):
            MarkdownHeadingView(
                level: level,
                content: inline,
                anchorID: headingSlugs[path],
                options: options,
                style: style,
                palette: palette,
                tones: tones
            )
        case .paragraph(let inline):
            MarkdownParagraphView(
                content: inline,
                options: options,
                style: style,
                palette: palette,
                tones: tones
            )
        case .list(let list):
            MarkdownListView(
                list: list,
                path: path,
                headingSlugs: headingSlugs,
                options: options,
                style: style,
                palette: palette,
                tones: tones
            )
        case .blockquote(let blocks):
            MarkdownBlockquoteView(
                blocks: blocks,
                path: path,
                headingSlugs: headingSlugs,
                options: options,
                style: style,
                palette: palette
            )
        case .codeBlock(let codeBlock):
            MarkdownCodeBlockView(
                block: codeBlock,
                style: style,
                palette: palette
            )
        case .thematicBreak:
            MarkdownThematicBreakView(palette: palette)
        case .table(let table):
            MarkdownTableView(
                table: table,
                options: options,
                style: style,
                palette: palette,
                tones: tones
            )
        }
    }
}

private struct MarkdownHeadingView: View {
    let level: Int
    let content: [MarkdownInline]
    let anchorID: String?
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette
    let tones: MarkdownTextTones

    var body: some View {
        let heading = style.heading(level: level)
        let color = heading.usesSecondaryColor ? tones.secondary : tones.heading
        if let anchorID {
            headingContent(color: color, heading: heading)
                .id(anchorID)
                .background(alignment: .topLeading) {
                    if let coordinateSpace = options.headingFrameCoordinateSpace {
                        GeometryReader { geometry in
                            Color.clear.preference(
                                key: MarkdownHeadingFramesPreferenceKey.self,
                                value: [
                                    anchorID: Double(
                                        geometry.frame(
                                            in: .named(coordinateSpace)
                                        ).minY
                                    ),
                                ]
                            )
                        }
                    }
                }
        } else {
            headingContent(color: color, heading: heading)
        }
    }

    private func headingContent(
        color: Color,
        heading: MarkdownHeadingStyle
    ) -> some View {
        MarkdownInlineFlowView(
            content: content,
            fontSize: heading.fontSize,
            weight: heading.weight,
            textColor: color,
            strongColor: color,
            lineSpacing: style.headingLineSpacing,
            options: options,
            style: style,
            palette: palette
        )
    }
}

private struct MarkdownParagraphView: View {
    let content: [MarkdownInline]
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette
    let tones: MarkdownTextTones

    var body: some View {
        MarkdownInlineFlowView(
            content: content,
            fontSize: style.bodyFontSize,
            weight: .regular,
            textColor: tones.body,
            strongColor: tones.strong,
            lineSpacing: style.lineSpacing,
            options: options,
            style: style,
            palette: palette
        )
    }
}

private struct MarkdownListView: View {
    let list: MarkdownList
    let path: MarkdownBlockPath
    let headingSlugs: [MarkdownBlockPath: String]
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette
    let tones: MarkdownTextTones

    var body: some View {
        VStack(alignment: .leading, spacing: style.listItemSpacing) {
            ForEach(Array(list.items.enumerated()), id: \.offset) { index, item in
                VStack(alignment: .leading, spacing: style.listItemSpacing) {
                    HStack(alignment: .firstTextBaseline, spacing: style.listMarkerSpacing) {
                        Text(marker(for: index))
                            .font(.system(size: markerFontSize))
                            .foregroundStyle(
                                tones.secondary.opacity(markerOpacity)
                            )
                            .frame(
                                width: style.listMarkerWidth,
                                alignment: .center
                            )
                            .offset(x: list.kind == .unordered ? 3 : 0)

                        MarkdownInlineFlowView(
                            content: item.content,
                            fontSize: style.bodyFontSize,
                            weight: .regular,
                            textColor: tones.body,
                            strongColor: tones.strong,
                            lineSpacing: style.lineSpacing,
                            options: options,
                            style: style,
                            palette: palette
                        )
                    }

                    if !item.children.isEmpty {
                        MarkdownBlocksView(
                            blocks: item.children,
                            basePath: path.appending(.listItem(index)),
                            headingSlugs: headingSlugs,
                            options: options,
                            style: style,
                            palette: palette,
                            tones: tones
                        )
                        .padding(.leading, style.listNestedIndent)
                    }
                }
            }
        }
    }

    private var markerFontSize: CGFloat {
        switch list.kind {
        case .unordered:
            return style.bodyFontSize * 0.9
        case .ordered:
            return style.bodyFontSize
        }
    }

    private var markerOpacity: Double {
        switch list.kind {
        case .unordered:
            return 0.68
        case .ordered:
            return 0.75
        }
    }

    private func marker(for index: Int) -> String {
        switch list.kind {
        case .unordered:
            return "•"
        case .ordered(let start):
            return "\(start + index)."
        }
    }
}

private struct MarkdownBlockquoteView: View {
    let blocks: [MarkdownBlock]
    let path: MarkdownBlockPath
    let headingSlugs: [MarkdownBlockPath: String]
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette

    var body: some View {
        MarkdownBlocksView(
            blocks: blocks,
            basePath: path.appending(.blockquote),
            headingSlugs: headingSlugs,
            options: options,
            style: style,
            palette: palette,
            tones: .uniform(palette.quoteText)
        )
        .padding(.leading, style.blockquoteIndent)
        .overlay(alignment: .leading) {
            RoundedRectangle(cornerRadius: style.blockquoteBarWidth / 2)
                .fill(palette.quoteBar)
                .frame(width: style.blockquoteBarWidth)
        }
    }
}

private struct MarkdownCodeBlockView: View {
    let block: MarkdownCodeBlock
    let style: MarkdownStyle
    let palette: MarkdownColorPalette

    @State private var isCopied = false

    private var presentation: MarkdownCodeBlockPresentation {
        MarkdownCodeBlockPresentation(block)
    }

    private var headerFontSize: CGFloat {
        style.codeFontSize * 0.84
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Text(presentation.copyText)
                .font(.system(size: style.codeFontSize, design: .monospaced))
                .foregroundStyle(palette.codeText)
                .lineSpacing(style.codeFontSize * 0.32)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, style.codePaddingHorizontal)
                .padding(.vertical, style.codePaddingVertical)
                .textSelection(.enabled)
        }
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(palette.codeBackground)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(palette.divider, lineWidth: 1)
        )
        .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
        .task(id: isCopied) {
            guard isCopied else { return }
            try? await Task.sleep(for: MarkdownCodeBlockCopyFeedback.resetDelay)
            guard !Task.isCancelled else { return }
            isCopied = false
        }
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 8) {
            Text(presentation.languageLabel)
                .font(.system(size: headerFontSize, weight: .semibold, design: .monospaced))
                .foregroundStyle(palette.codeHeaderText)
                .lineLimit(1)

            Spacer(minLength: 8)

            Button {
                copy()
            } label: {
                Text(
                    isCopied
                        ? MarkdownCodeBlockCopyFeedback.copiedTitle
                        : MarkdownCodeBlockCopyFeedback.idleTitle
                )
                .font(.system(size: headerFontSize, weight: .semibold, design: .monospaced))
                .foregroundStyle(palette.codeHeaderText)
                .padding(.horizontal, 4)
                .padding(.vertical, 3)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(
                isCopied
                    ? MarkdownCodeBlockCopyFeedback.copiedAccessibilityLabel
                    : MarkdownCodeBlockCopyFeedback.idleAccessibilityLabel
            )
        }
        .padding(.horizontal, style.codeHeaderPaddingHorizontal)
        .padding(.vertical, style.codeHeaderPaddingVertical)
        .background(palette.codeHeaderBackground)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(palette.divider)
                .frame(height: 1)
        }
    }

    private func copy() {
        MarkdownCodeBlockCopy.copy(presentation)
        isCopied = true
        LimeAccessibility.announce(MarkdownCodeBlockCopyFeedback.announcement)
    }
}

private struct MarkdownThematicBreakView: View {
    let palette: MarkdownColorPalette

    var body: some View {
        Rectangle()
            .fill(palette.divider)
            .frame(height: 1)
    }
}
