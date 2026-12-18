import SwiftUI
import UIKit

struct MarkdownView: View {
    let text: String

    @State private var cache = MarkdownParseCache()
    @ScaledMetric(relativeTo: .body) private var bodyFontSize: CGFloat = 15

    var body: some View {
        MarkdownBlocksView(blocks: cache.blocks(for: text))
            .frame(maxWidth: .infinity, alignment: .leading)
            .textSelection(.enabled)
            .environment(\.markdownScale, bodyFontSize / 15)
            .environment(\.openURL, OpenURLAction { url in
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
    private var cachedBlocks: [MarkdownBlock] = []

    func blocks(for text: String) -> [MarkdownBlock] {
        if let cachedText, cachedText == text {
            return cachedBlocks
        }
        let blocks = MarkdownParser.parse(text)
        cachedText = text
        cachedBlocks = blocks
        return blocks
    }
}

private struct MarkdownScaleKey: EnvironmentKey {
    static let defaultValue: CGFloat = 1
}

extension EnvironmentValues {
    var markdownScale: CGFloat {
        get { self[MarkdownScaleKey.self] }
        set { self[MarkdownScaleKey.self] = newValue }
    }
}

private struct MarkdownBlocksView: View {
    let blocks: [MarkdownBlock]
    var textColor: Color = LimeTheme.ink

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(blocks.enumerated()), id: \.offset) { index, block in
                MarkdownBlockView(
                    block: block,
                    textColor: textColor,
                    isFirst: index == 0,
                    isLast: index == blocks.count - 1
                )
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct MarkdownBlockLayout {
    let top: CGFloat
    let bottom: CGFloat
}

private struct MarkdownBlockView: View {
    let block: MarkdownBlock
    let textColor: Color
    let isFirst: Bool
    let isLast: Bool

    var body: some View {
        content
            .padding(.top, layout.top)
            .padding(.bottom, layout.bottom)
    }

    @ViewBuilder
    private var content: some View {
        switch block {
        case .heading(let level, let inline):
            MarkdownHeadingView(level: level, content: inline, textColor: textColor)
        case .paragraph(let inline):
            MarkdownParagraphView(content: inline, textColor: textColor)
        case .list(let list):
            MarkdownListView(list: list, textColor: textColor)
        case .blockquote(let blocks):
            MarkdownBlockquoteView(blocks: blocks, textColor: textColor)
        case .codeBlock(let codeBlock):
            MarkdownCodeBlockView(block: codeBlock)
        case .thematicBreak:
            MarkdownThematicBreakView()
        }
    }

    private var layout: MarkdownBlockLayout {
        switch block {
        case .heading(let level, _):
            let top: CGFloat
            if isFirst {
                top = 0
            } else if level == 2 {
                top = 6
            } else if level > 2 {
                top = 3
            } else {
                top = 0
            }
            let bottom: CGFloat = isLast ? 0 : (level == 1 ? 8 : 6)
            return MarkdownBlockLayout(top: top, bottom: bottom)
        case .codeBlock:
            return MarkdownBlockLayout(top: isFirst ? 0 : 1, bottom: isLast ? 0 : 9)
        case .thematicBreak:
            return MarkdownBlockLayout(top: isFirst ? 0 : 3, bottom: isLast ? 0 : 9)
        case .paragraph, .list, .blockquote:
            return MarkdownBlockLayout(top: 0, bottom: isLast ? 0 : 9)
        }
    }
}

private struct MarkdownHeadingView: View {
    let level: Int
    let content: [MarkdownInline]
    let textColor: Color

    @Environment(\.markdownScale) private var scale

    private static let styles: [(size: CGFloat, weight: Font.Weight)] = [
        (22, .bold),
        (16, .bold),
        (15, .semibold),
        (14.5, .semibold),
        (14, .semibold),
        (13.5, .semibold),
    ]

    var body: some View {
        let style = Self.styles[min(max(level, 1), 6) - 1]
        Text(
            MarkdownInlineRenderer.attributedString(
                for: content,
                style: MarkdownInlineRenderer.Style(
                    fontSize: style.size,
                    weight: style.weight,
                    color: textColor,
                    scale: scale
                )
            )
        )
        .lineSpacing(2)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct MarkdownParagraphView: View {
    let content: [MarkdownInline]
    let textColor: Color

    @Environment(\.markdownScale) private var scale

    var body: some View {
        Text(
            MarkdownInlineRenderer.attributedString(
                for: content,
                style: MarkdownInlineRenderer.Style(
                    fontSize: MarkdownInlineRenderer.Style.bodyFontSize,
                    color: textColor,
                    scale: scale
                )
            )
        )
        .lineSpacing(5)
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct MarkdownListView: View {
    let list: MarkdownList
    let textColor: Color

    @Environment(\.markdownScale) private var scale

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            ForEach(Array(list.items.enumerated()), id: \.offset) { index, item in
                VStack(alignment: .leading, spacing: 3) {
                    HStack(alignment: .firstTextBaseline, spacing: 5) {
                        Text(marker(for: index))
                            .font(.system(size: MarkdownInlineRenderer.Style.bodyFontSize * scale))
                            .foregroundStyle(textColor)
                            .frame(minWidth: 14 * scale, alignment: .leading)

                        Text(
                            MarkdownInlineRenderer.attributedString(
                                for: item.content,
                                style: MarkdownInlineRenderer.Style(
                                    fontSize: MarkdownInlineRenderer.Style.bodyFontSize,
                                    color: textColor,
                                    scale: scale
                                )
                            )
                        )
                        .lineSpacing(5)
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }

                    if !item.children.isEmpty {
                        MarkdownBlocksView(blocks: item.children, textColor: textColor)
                            .padding(.leading, 19 * scale)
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
    let textColor: Color

    var body: some View {
        MarkdownBlocksView(blocks: blocks, textColor: textColor)
            .padding(.leading, 12)
            .overlay(alignment: .leading) {
                RoundedRectangle(cornerRadius: 1.5)
                    .fill(LimeTheme.line)
                    .frame(width: 3)
            }
    }
}

private struct MarkdownCodeBlockView: View {
    let block: MarkdownCodeBlock
    @State private var isCopied = false
    @Environment(\.markdownScale) private var scale

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            header
            Text(block.code)
                .font(.system(size: 12.5 * scale, design: .monospaced))
                .foregroundStyle(LimeTheme.codeForeground)
                .lineSpacing(4)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 12)
                .padding(.vertical, 11)
                .textSelection(.enabled)
        }
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(LimeTheme.codeBackground)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(LimeTheme.line, lineWidth: 1)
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
                .font(.system(size: 10.5 * scale, weight: .semibold, design: .monospaced))
                .foregroundStyle(LimeTheme.ink2)
                .lineLimit(1)

            Spacer(minLength: 8)

            Button {
                copy()
            } label: {
                Text(isCopied ? "已复制" : "复制")
                    .font(.system(size: 10.5 * scale, weight: .semibold, design: .monospaced))
                    .foregroundStyle(LimeTheme.ink2)
                    .padding(.horizontal, 4)
                    .padding(.vertical, 3)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(isCopied ? "已复制" : "复制代码")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 7)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(LimeTheme.line)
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
        UIAccessibility.post(notification: .announcement, argument: "已复制")
    }
}

private struct MarkdownThematicBreakView: View {
    var body: some View {
        Rectangle()
            .fill(LimeTheme.line)
            .frame(height: 1)
            .padding(.vertical, 3)
    }
}
