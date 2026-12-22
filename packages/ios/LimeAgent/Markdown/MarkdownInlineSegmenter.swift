import Foundation

enum MarkdownInlineSegment: Equatable, Sendable {
    case text([MarkdownInline])
    case image(
        alt: [MarkdownInline],
        source: String,
        title: String?,
        linkDestination: String?
    )
}

enum MarkdownInlineSegmenter {
    static func segments(from inlines: [MarkdownInline]) -> [MarkdownInlineSegment] {
        build(inlines, wrappers: [], linkDestination: nil)
    }

    private static func build(
        _ inlines: [MarkdownInline],
        wrappers: [([MarkdownInline]) -> MarkdownInline],
        linkDestination: String?
    ) -> [MarkdownInlineSegment] {
        var result: [MarkdownInlineSegment] = []
        var textBuffer: [MarkdownInline] = []

        func wrappedText(_ run: [MarkdownInline]) -> [MarkdownInline] {
            var wrapped = run
            for wrapper in wrappers.reversed() {
                wrapped = [wrapper(wrapped)]
            }
            return wrapped
        }

        func flushText() {
            guard !textBuffer.isEmpty else { return }
            append(.text(wrappedText(textBuffer)), to: &result)
            textBuffer = []
        }

        for inline in inlines {
            switch inline {
            case .emphasis(let children):
                flushText()
                let child = build(
                    children,
                    wrappers: wrappers + [{ .emphasis($0) }],
                    linkDestination: linkDestination
                )
                append(contentsOf: child, to: &result)
            case .strong(let children):
                flushText()
                let child = build(
                    children,
                    wrappers: wrappers + [{ .strong($0) }],
                    linkDestination: linkDestination
                )
                append(contentsOf: child, to: &result)
            case .strikethrough(let children):
                flushText()
                let child = build(
                    children,
                    wrappers: wrappers + [{ .strikethrough($0) }],
                    linkDestination: linkDestination
                )
                append(contentsOf: child, to: &result)
            case .link(let children, let destination, let title):
                flushText()
                let child = build(
                    children,
                    wrappers: wrappers + [{
                        .link(text: $0, destination: destination, title: title)
                    }],
                    linkDestination: linkDestination ?? destination
                )
                append(contentsOf: child, to: &result)
            case .image(let alt, let source, let title):
                flushText()
                append(
                    .image(
                        alt: alt,
                        source: source,
                        title: title,
                        linkDestination: linkDestination
                    ),
                    to: &result
                )
            case .text, .softBreak, .hardBreak, .code:
                textBuffer.append(inline)
            }
        }
        flushText()
        return result
    }

    private static func append(
        contentsOf segments: [MarkdownInlineSegment],
        to result: inout [MarkdownInlineSegment]
    ) {
        for segment in segments {
            append(segment, to: &result)
        }
    }

    private static func append(
        _ segment: MarkdownInlineSegment,
        to result: inout [MarkdownInlineSegment]
    ) {
        switch (result.last, segment) {
        case (.text(let existing)?, .text(let next)):
            result[result.count - 1] = .text(existing + next)
        default:
            result.append(segment)
        }
    }
}
