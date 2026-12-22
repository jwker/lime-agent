import Foundation

enum MarkdownInlineText {
    static func plainText(for inlines: [MarkdownInline]) -> String {
        var result = ""
        append(inlines, to: &result)
        return result
    }

    private static func append(_ inlines: [MarkdownInline], to result: inout String) {
        for inline in inlines {
            switch inline {
            case .text(let text), .code(let text):
                result.append(text)
            case .softBreak, .hardBreak:
                result.append("\n")
            case .emphasis(let children),
                 .strong(let children),
                 .strikethrough(let children):
                append(children, to: &result)
            case .link(let text, _, _):
                append(text, to: &result)
            case .image(let alt, _, _):
                append(alt, to: &result)
            }
        }
    }
}
