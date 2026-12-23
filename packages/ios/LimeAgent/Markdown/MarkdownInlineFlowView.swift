import SwiftUI

enum MarkdownInlineAlignment: Equatable, Sendable {
    case leading
    case center
    case trailing

    var frameAlignment: Alignment {
        switch horizontalAlignment {
        case .center:
            return .center
        case .trailing:
            return .trailing
        default:
            return .leading
        }
    }

    var horizontalAlignment: HorizontalAlignment {
        switch self {
        case .leading:
            return .leading
        case .center:
            return .center
        case .trailing:
            return .trailing
        }
    }

    var textAlignment: TextAlignment {
        switch horizontalAlignment {
        case .center:
            return .center
        case .trailing:
            return .trailing
        default:
            return .leading
        }
    }
}

struct MarkdownTextTones {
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

struct MarkdownInlineFlowView: View {
    let content: [MarkdownInline]
    let fontSize: CGFloat
    let weight: Font.Weight
    let textColor: Color
    let strongColor: Color
    let lineSpacing: CGFloat
    let options: MarkdownRenderOptions
    let style: MarkdownStyle
    let palette: MarkdownColorPalette
    var alignment: MarkdownInlineAlignment = .leading

    var body: some View {
        MarkdownInlineFlowLayout(
            alignment: alignment,
            horizontalSpacing: style.listMarkerSpacing,
            verticalSpacing: style.blockSpacing / 2
        ) {
            ForEach(Array(segments.enumerated()), id: \.offset) { _, segment in
                segmentView(segment)
            }
        }
        .frame(maxWidth: .infinity, alignment: alignment.frameAlignment)
    }

    private var segments: [MarkdownInlineSegment] {
        MarkdownInlineSegmenter.segments(from: content)
    }

    @ViewBuilder
    private func segmentView(_ segment: MarkdownInlineSegment) -> some View {
        switch segment {
        case .text(let inlines):
            textView(inlines)
        case .image(let alt, let source, let title, let linkDestination):
            let context = MarkdownImageContext(
                alt: alt,
                source: source,
                title: title,
                linkDestination: linkDestination,
                resolveLink: options.resolveLink
            )
            if let imageBuilder = options.imageBuilder {
                imageBuilder(context)
            } else {
                MarkdownDefaultImageView(
                    context: context,
                    remoteImageLoader: options.remoteImageLoader
                )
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
                    inlineCodeFontSize: style.inlineCodeFontSize,
                    codeForeground: palette.inlineCodeText,
                    codeBackground: palette.inlineCodeBackground,
                    resolveLink: options.resolveLink
                )
            )
        )
        .lineSpacing(lineSpacing)
        .multilineTextAlignment(alignment.textAlignment)
        .fixedSize(horizontal: false, vertical: true)
    }
}

private struct MarkdownInlineFlowLayout: Layout {
    let alignment: MarkdownInlineAlignment
    let horizontalSpacing: CGFloat
    let verticalSpacing: CGFloat

    private struct Item {
        let index: Int
        let x: CGFloat
        let size: CGSize
    }

    private struct Row {
        var items: [Item] = []
        var width: CGFloat = 0
        var height: CGFloat = 0
    }

    private struct Placement {
        let index: Int
        let origin: CGPoint
        let size: CGSize
    }

    private struct Result {
        let size: CGSize
        let placements: [Placement]
    }

    func sizeThatFits(
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) -> CGSize {
        layout(proposalWidth: proposal.width, subviews: subviews).size
    }

    func placeSubviews(
        in bounds: CGRect,
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) {
        let result = layout(proposalWidth: bounds.width, subviews: subviews)
        for placement in result.placements {
            guard subviews.indices.contains(placement.index) else { continue }
            subviews[placement.index].place(
                at: CGPoint(
                    x: bounds.minX + placement.origin.x,
                    y: bounds.minY + placement.origin.y
                ),
                anchor: .topLeading,
                proposal: ProposedViewSize(placement.size)
            )
        }
    }

    private func layout(proposalWidth: CGFloat?, subviews: Subviews) -> Result {
        guard !subviews.isEmpty else {
            return Result(size: .zero, placements: [])
        }
        let availableWidth = proposalWidth.flatMap { width in
            width.isFinite && width > 0 ? width : nil
        }
        var rows: [Row] = []
        var current = Row()

        for index in subviews.indices {
            let view = subviews[index]
            let ideal = sanitized(view.sizeThatFits(.unspecified))
            if !current.items.isEmpty,
               let availableWidth,
               current.width + horizontalSpacing + ideal.width > availableWidth + 0.5 {
                rows.append(current)
                current = Row()
            }

            var size = ideal
            if let availableWidth {
                let occupied = current.items.isEmpty ? 0 : current.width + horizontalSpacing
                let remaining = max(availableWidth - occupied, 0)
                if size.width > remaining + 0.5 || size.width <= 0 {
                    size = sanitized(
                        view.sizeThatFits(
                            ProposedViewSize(width: max(remaining, 1), height: nil)
                        )
                    )
                }
            }

            let x = current.items.isEmpty ? 0 : current.width + horizontalSpacing
            current.items.append(Item(index: index, x: x, size: size))
            current.width = x + size.width
            current.height = max(current.height, size.height)
        }
        if !current.items.isEmpty {
            rows.append(current)
        }

        var placements: [Placement] = []
        var y: CGFloat = 0
        var widestRow: CGFloat = 0
        for (rowIndex, row) in rows.enumerated() {
            let rowWidth = availableWidth ?? row.width
            let offsetX: CGFloat
            switch alignment {
            case .leading:
                offsetX = 0
            case .center:
                offsetX = max((rowWidth - row.width) / 2, 0)
            case .trailing:
                offsetX = max(rowWidth - row.width, 0)
            }
            for item in row.items {
                placements.append(
                    Placement(
                        index: item.index,
                        origin: CGPoint(
                            x: offsetX + item.x,
                            y: y + max((row.height - item.size.height) / 2, 0)
                        ),
                        size: item.size
                    )
                )
            }
            widestRow = max(widestRow, row.width)
            y += row.height
            if rowIndex < rows.count - 1 {
                y += verticalSpacing
            }
        }

        return Result(
            size: CGSize(width: availableWidth ?? widestRow, height: y),
            placements: placements
        )
    }

    private func sanitized(_ size: CGSize) -> CGSize {
        CGSize(
            width: size.width.isFinite ? max(size.width, 0) : 0,
            height: size.height.isFinite ? max(size.height, 0) : 0
        )
    }
}
