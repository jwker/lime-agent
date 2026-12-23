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

    static func isExternalReference(_ value: String) -> Bool {
        value.hasPrefix("//") || hasScheme(value)
    }

    static func hasScheme(_ value: String) -> Bool {
        guard let colon = value.firstIndex(of: ":") else { return false }
        let scheme = value[..<colon]
        guard let first = scheme.unicodeScalars.first, isASCIIAlpha(first) else {
            return false
        }
        return scheme.unicodeScalars.allSatisfy { scalar in
            isASCIIAlpha(scalar)
                || (48...57).contains(scalar.value)
                || scalar.value == 43
                || scalar.value == 45
                || scalar.value == 46
        }
    }

    private static func isASCIIAlpha(_ scalar: Unicode.Scalar) -> Bool {
        (65...90).contains(scalar.value) || (97...122).contains(scalar.value)
    }
}

enum MarkdownInlineRenderer {
    struct Style {
        let fontSize: CGFloat
        let weight: Font.Weight
        let color: Color
        let strongColor: Color
        let linkColor: Color
        let isItalic: Bool
        let isStrikethrough: Bool
        let isCode: Bool
        let linkURL: URL?
        let inlineCodeFontSize: CGFloat
        let codeForeground: Color
        let codeBackground: Color
        let resolveLink: (String) -> URL?

        init(
            fontSize: CGFloat,
            weight: Font.Weight = .regular,
            color: Color = LimeTheme.ink,
            strongColor: Color? = nil,
            linkColor: Color = LimeTheme.link,
            isItalic: Bool = false,
            isStrikethrough: Bool = false,
            isCode: Bool = false,
            linkURL: URL? = nil,
            inlineCodeFontSize: CGFloat = 14.4,
            codeForeground: Color = LimeTheme.codeForeground,
            codeBackground: Color = LimeTheme.codeBackground,
            resolveLink: @escaping (String) -> URL? = {
                MarkdownLinkPolicy.externalURL(for: $0)
            }
        ) {
            self.fontSize = fontSize
            self.weight = weight
            self.color = color
            self.strongColor = strongColor ?? color
            self.linkColor = linkColor
            self.isItalic = isItalic
            self.isStrikethrough = isStrikethrough
            self.isCode = isCode
            self.linkURL = linkURL
            self.inlineCodeFontSize = inlineCodeFontSize
            self.codeForeground = codeForeground
            self.codeBackground = codeBackground
            self.resolveLink = resolveLink
        }

        func overriding(
            weight: Font.Weight? = nil,
            color: Color? = nil,
            isItalic: Bool? = nil,
            isStrikethrough: Bool? = nil,
            isCode: Bool? = nil,
            linkURL: URL? = nil
        ) -> Style {
            Style(
                fontSize: fontSize,
                weight: weight ?? self.weight,
                color: color ?? self.color,
                strongColor: strongColor,
                linkColor: linkColor,
                isItalic: isItalic ?? self.isItalic,
                isStrikethrough: isStrikethrough ?? self.isStrikethrough,
                isCode: isCode ?? self.isCode,
                linkURL: linkURL ?? self.linkURL,
                inlineCodeFontSize: inlineCodeFontSize,
                codeForeground: codeForeground,
                codeBackground: codeBackground,
                resolveLink: resolveLink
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
                append(
                    children,
                    to: &result,
                    style: style.overriding(weight: .bold, color: style.strongColor)
                )
            case .strikethrough(let children):
                append(children, to: &result, style: style.overriding(isStrikethrough: true))
            case .link(let text, let destination, _):
                let linkURL = style.resolveLink(destination)
                let linkStyle = linkURL.map { style.overriding(linkURL: $0) } ?? style
                append(text, to: &result, style: linkStyle)
            case .image(let alt, _, _):
                appendText(
                    MarkdownImagePolicy.fallbackText(
                        alt: MarkdownInlineText.plainText(for: alt)
                    ),
                    to: &result,
                    style: style
                )
            }
        }
    }

    private static func appendText(
        _ text: String,
        to result: inout AttributedString,
        style: Style
    ) {
        guard !text.isEmpty else { return }
        var run = AttributedString(text)

        let baseSize = style.isCode ? style.inlineCodeFontSize : style.fontSize
        var font = Font.system(
            size: baseSize,
            weight: style.weight,
            design: style.isCode ? .monospaced : .default
        )
        if style.isItalic {
            font = font.italic()
        }
        run.font = font

        if style.isCode {
            run.foregroundColor = style.linkURL == nil ? style.codeForeground : style.linkColor
            run.backgroundColor = style.codeBackground
        } else {
            run.foregroundColor = style.linkURL == nil ? style.color : style.linkColor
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
