import SwiftUI
import UIKit

struct MarkdownRenderOptions {
    var parseImages = false
    var resolveLink: (String) -> URL? = { MarkdownLinkPolicy.externalURL(for: $0) }
    var imageBuilder: ((String) -> AnyView)?
    var onOpenURL: ((URL) -> Bool)?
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
        MarkdownBlocksView(
            blocks: cache.blocks(for: text, parseImages: options.parseImages),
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

private struct MarkdownTextTones {
    let body: Color
    let heading: Color
    let strong: Color
    let secondary: Color

    static func standard(_ palette: MarkdownColorPalette) -> MarkdownTextTones {
        MarkdownTextTones(
            body: palette.bodyText,
            heading: palette.headingText,
            strong: palette.strongText,
            secondary: palette.secondaryText
        )
    }

    static func uniform(_ color: Color) -> MarkdownTextTones {
        MarkdownTextTones(
            body: color,
            heading: color,
            strong: color,
            secondary: color
        )
    }
}

private struct MarkdownBlocksView: View {
    let blocks: [MarkdownBlock]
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
                options: options,
                style: style,
                palette: palette,
                tones: tones
            )
        case .blockquote(let blocks):
            MarkdownBlockquoteView(
                blocks: blocks,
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
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette
    let tones: MarkdownTextTones

    var body: some View {
        let heading = style.heading(level: level)
        let color = heading.usesSecondaryColor ? tones.secondary : tones.heading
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

private enum MarkdownInlineSegment {
    case text([MarkdownInline])
    case image(alt: [MarkdownInline], source: String, title: String?)
}

private struct MarkdownInlineFlowView: View {
    let content: [MarkdownInline]
    let fontSize: CGFloat
    let weight: Font.Weight
    let textColor: Color
    let strongColor: Color
    let lineSpacing: CGFloat
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette

    var body: some View {
        VStack(alignment: .leading, spacing: style.blockSpacing / 2) {
            ForEach(Array(segments.enumerated()), id: \.offset) { _, segment in
                segmentView(segment)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private var segments: [MarkdownInlineSegment] {
        var result: [MarkdownInlineSegment] = []
        var buffer: [MarkdownInline] = []
        for inline in content {
            if case .image(let alt, let source, let title) = inline {
                if !buffer.isEmpty {
                    result.append(.text(buffer))
                    buffer = []
                }
                result.append(.image(alt: alt, source: source, title: title))
            } else {
                buffer.append(inline)
            }
        }
        if !buffer.isEmpty {
            result.append(.text(buffer))
        }
        return result
    }

    @ViewBuilder
    private func segmentView(_ segment: MarkdownInlineSegment) -> some View {
        switch segment {
        case .text(let inlines):
            textView(inlines)
        case .image(let alt, let source, let title):
            if let imageBuilder = options.imageBuilder {
                imageBuilder(source)
            } else {
                textView([.image(alt: alt, source: source, title: title)])
            }
        }
    }

    private func textView(_ inlines: [MarkdownInline]) -> some View {
        Text(
            MarkdownInlineRenderer.attributedString(
                for: inlines,
                style: MarkdownInlineRenderer.Style(
                    fontSize: fontSize,
                    weight: weight,
                    color: textColor,
                    strongColor: strongColor,
                    linkColor: palette.link,
                    codeFontSize: style.codeFontSize,
                    codeForeground: palette.inlineCodeText,
                    codeBackground: palette.inlineCodeBackground,
                    resolveLink: options.resolveLink
                )
            )
        )
        .lineSpacing(lineSpacing)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct MarkdownListView: View {
    let list: MarkdownList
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
                            .font(.system(size: style.bodyFontSize))
                            .foregroundStyle(tones.secondary)
                            .frame(minWidth: style.listMarkerWidth, alignment: .leading)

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
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette

    var body: some View {
        MarkdownBlocksView(
            blocks: blocks,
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

    private var headerFontSize: CGFloat {
        style.codeFontSize * 0.84
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Text(block.code)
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
            try? await Task.sleep(for: .seconds(1.5))
            guard !Task.isCancelled else { return }
            isCopied = false
        }
    }

    private var header: some View {
        HStack(alignment: .center, spacing: 8) {
            Text(languageLabel)
                .font(.system(size: headerFontSize, weight: .semibold, design: .monospaced))
                .foregroundStyle(palette.codeHeaderText)
                .lineLimit(1)

            Spacer(minLength: 8)

            Button {
                copy()
            } label: {
                Text(isCopied ? "已复制" : "复制")
                    .font(.system(size: headerFontSize, weight: .semibold, design: .monospaced))
                    .foregroundStyle(palette.codeHeaderText)
                    .padding(.horizontal, 4)
                    .padding(.vertical, 3)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(isCopied ? "已复制" : "复制代码")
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

    private var languageLabel: String {
        guard let language = block.language, !language.isEmpty else { return "text" }
        return language
    }

    private func copy() {
        UIPasteboard.general.string = block.code
        isCopied = true
        LimeAccessibility.announce("已复制")
    }
}

private struct MarkdownTableView: View {
    let table: MarkdownTable
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette
    let tones: MarkdownTextTones

    var body: some View {
        VStack(alignment: .leading, spacing: style.lineSpacing) {
            rowView(table.header)
            ForEach(Array(table.rows.enumerated()), id: \.offset) { _, row in
                rowView(row)
            }
        }
    }

    private func rowView(_ cells: [[MarkdownInline]]) -> some View {
        MarkdownInlineFlowView(
            content: joinedCells(cells),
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

    private func joinedCells(_ cells: [[MarkdownInline]]) -> [MarkdownInline] {
        var result: [MarkdownInline] = []
        for (index, cell) in cells.enumerated() {
            if index > 0 {
                result.append(.text(" | "))
            }
            result.append(contentsOf: cell)
        }
        return result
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
