import SwiftUI

enum MarkdownLinkPolicy {
    static func externalURL(for destination: String) -> URL? {
        guard let url = URL(string: destination), isAllowed(url) else {
            return nil
        }
        return url
    }

    static func isAllowed(_ url: URL) -> Bool {
        guard let scheme = url.scheme?.lowercased() else { return false }
        return scheme == "http" || scheme == "https"
    }
}

enum MarkdownInlineRenderer {
    struct Style {
        static let bodyFontSize: CGFloat = 15
        static let codeFontSize: CGFloat = 12.5

        let fontSize: CGFloat
        let weight: Font.Weight
        let color: Color
        let isItalic: Bool
        let isStrikethrough: Bool
        let isCode: Bool
        let linkURL: URL?
        let resolveLink: (String) -> URL?
        let scale: CGFloat

        init(
            fontSize: CGFloat,
            weight: Font.Weight = .regular,
            color: Color = LimeTheme.ink,
            isItalic: Bool = false,
            isStrikethrough: Bool = false,
            isCode: Bool = false,
            linkURL: URL? = nil,
            resolveLink: @escaping (String) -> URL? = {
                MarkdownLinkPolicy.externalURL(for: $0)
            },
            scale: CGFloat = 1
        ) {
            self.fontSize = fontSize
            self.weight = weight
            self.color = color
            self.isItalic = isItalic
            self.isStrikethrough = isStrikethrough
            self.isCode = isCode
            self.linkURL = linkURL
            self.resolveLink = resolveLink
            self.scale = scale
        }

        func overriding(
            weight: Font.Weight? = nil,
            isItalic: Bool? = nil,
            isStrikethrough: Bool? = nil,
            isCode: Bool? = nil,
            linkURL: URL? = nil
        ) -> Style {
            Style(
                fontSize: fontSize,
                weight: weight ?? self.weight,
                color: color,
                isItalic: isItalic ?? self.isItalic,
                isStrikethrough: isStrikethrough ?? self.isStrikethrough,
                isCode: isCode ?? self.isCode,
                linkURL: linkURL ?? self.linkURL,
                resolveLink: resolveLink,
                scale: scale
            )
        }
    }

    static func attributedString(
        for inlines: [MarkdownInline],
        style: Style
    ) -> AttributedString {
        var result = AttributedString()
        append(inlines, to: &result, style: style)
        return result
    }

    private static func append(
        _ inlines: [MarkdownInline],
        to result: inout AttributedString,
        style: Style
    ) {
        for inline in inlines {
            switch inline {
            case .text(let text):
                appendText(text, to: &result, style: style)
            case .softBreak, .hardBreak:
                result.append(AttributedString("\n"))
            case .code(let code):
                appendText(code, to: &result, style: style.overriding(isCode: true))
            case .emphasis(let children):
                append(children, to: &result, style: style.overriding(isItalic: true))
            case .strong(let children):
                append(children, to: &result, style: style.overriding(weight: .bold))
            case .strikethrough(let children):
                append(children, to: &result, style: style.overriding(isStrikethrough: true))
            case .link(let text, let destination, _):
                let linkURL = style.resolveLink(destination)
                let linkStyle = linkURL.map { style.overriding(linkURL: $0) } ?? style
                append(text, to: &result, style: linkStyle)
            case .image(let alt, let source, let title):
                let titleSuffix = title.map { " \"\($0)\"" } ?? ""
                appendText(
                    "![\(plainText(for: alt))](\(source)\(titleSuffix))",
                    to: &result,
                    style: style
                )
            }
        }
    }

    private static func plainText(for inlines: [MarkdownInline]) -> String {
        var result = ""
        for inline in inlines {
            switch inline {
            case .text(let text), .code(let text):
                result.append(text)
            case .softBreak, .hardBreak:
                result.append("\n")
            case .emphasis(let children), .strong(let children), .strikethrough(let children):
                result.append(plainText(for: children))
            case .link(let text, _, _), .image(let text, _, _):
                result.append(plainText(for: text))
            }
        }
        return result
    }

    private static func appendText(
        _ text: String,
        to result: inout AttributedString,
        style: Style
    ) {
        guard !text.isEmpty else { return }
        var run = AttributedString(text)

        let baseSize = style.isCode ? Style.codeFontSize : style.fontSize
        var font = Font.system(
            size: baseSize * style.scale,
            weight: style.weight,
            design: style.isCode ? .monospaced : .default
        )
        if style.isItalic {
            font = font.italic()
        }
        run.font = font

        if style.isCode {
            run.foregroundColor = LimeTheme.codeForeground
            run.backgroundColor = LimeTheme.codeBackground
        } else {
            run.foregroundColor = style.color
        }
        if style.isStrikethrough {
            run.strikethroughStyle = Text.LineStyle(pattern: .solid)
        }
        if let linkURL = style.linkURL {
            run.link = linkURL
            run.underlineStyle = Text.LineStyle(pattern: .solid)
        }
        result.append(run)
    }
}
