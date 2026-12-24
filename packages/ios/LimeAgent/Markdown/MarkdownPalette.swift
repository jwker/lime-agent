import SwiftUI

struct MarkdownResolvedPalette: Equatable, Sendable {
    let bodyText: LimeColorValue
    let headingText: LimeColorValue
    let strongText: LimeColorValue
    let secondaryText: LimeColorValue
    let link: LimeColorValue
    let inlineCodeText: LimeColorValue
    let inlineCodeBackground: LimeColorValue
    let codeBackground: LimeColorValue
    let codeHeaderBackground: LimeColorValue
    let codeText: LimeColorValue
    let codeHeaderText: LimeColorValue
    let quoteBar: LimeColorValue
    let quoteText: LimeColorValue
    let divider: LimeColorValue
    let tableHeaderText: LimeColorValue
    let tableHeaderBackground: LimeColorValue
    let tableDivider: LimeColorValue
}

struct MarkdownColorPalette: Equatable, Sendable {
    let light: MarkdownResolvedPalette
    let dark: MarkdownResolvedPalette

    static let standard = MarkdownColorPalette(
        light: standardPalette(for: .light),
        dark: standardPalette(for: .dark)
    )

    static let userBubble: MarkdownColorPalette = {
        let light = MarkdownUserBubblePalette.derive(
            background: LimeTheme.accentToken.light,
            foreground: LimeTheme.accentForegroundToken.light
        )
        let dark = MarkdownUserBubblePalette.derive(
            background: LimeTheme.accentToken.dark,
            foreground: LimeTheme.accentForegroundToken.dark
        )
        return MarkdownColorPalette(light: light, dark: dark)
    }()

    func resolved(for scheme: LimeColorScheme) -> MarkdownResolvedPalette {
        switch scheme {
        case .light:
            return light
        case .dark:
            return dark
        }
    }

    var bodyText: Color { color(\.bodyText) }
    var headingText: Color { color(\.headingText) }
    var strongText: Color { color(\.strongText) }
    var secondaryText: Color { color(\.secondaryText) }
    var link: Color { color(\.link) }
    var inlineCodeText: Color { color(\.inlineCodeText) }
    var inlineCodeBackground: Color { color(\.inlineCodeBackground) }
    var codeBackground: Color { color(\.codeBackground) }
    var codeHeaderBackground: Color { color(\.codeHeaderBackground) }
    var codeText: Color { color(\.codeText) }
    var codeHeaderText: Color { color(\.codeHeaderText) }
    var quoteBar: Color { color(\.quoteBar) }
    var quoteText: Color { color(\.quoteText) }
    var divider: Color { color(\.divider) }
    var tableHeaderText: Color { color(\.tableHeaderText) }
    var tableHeaderBackground: Color { color(\.tableHeaderBackground) }
    var tableDivider: Color { color(\.tableDivider) }

    private func color(
        _ keyPath: KeyPath<MarkdownResolvedPalette, LimeColorValue>
    ) -> Color {
        LimeColorPair(light: light[keyPath: keyPath], dark: dark[keyPath: keyPath]).color
    }

    private static func standardPalette(for scheme: LimeColorScheme) -> MarkdownResolvedPalette {
        let ink = LimeTheme.inkToken.value(for: scheme)
        let ink2 = LimeTheme.ink2Token.value(for: scheme)
        let codeForeground = LimeTheme.codeForegroundToken.value(for: scheme)
        return MarkdownResolvedPalette(
            bodyText: ink,
            headingText: ink,
            strongText: ink,
            secondaryText: ink2,
            link: LimeTheme.linkToken.value(for: scheme),
            inlineCodeText: codeForeground,
            inlineCodeBackground: LimeTheme.inlineCodeBackgroundToken.value(for: scheme),
            codeBackground: LimeTheme.codeBackgroundToken.value(for: scheme),
            codeHeaderBackground: LimeTheme.codeHeaderBackgroundToken.value(for: scheme),
            codeText: codeForeground,
            codeHeaderText: ink2,
            quoteBar: LimeTheme.lineToken.value(for: scheme),
            quoteText: ink2,
            divider: LimeTheme.lineToken.value(for: scheme),
            tableHeaderText: ink,
            tableHeaderBackground: LimeTheme.chipBackgroundToken.value(for: scheme),
            tableDivider: LimeTheme.lineToken.value(for: scheme)
        )
    }
}

enum MarkdownUserBubblePalette {
    static func derive(
        background: LimeColorValue,
        foreground: LimeColorValue
    ) -> MarkdownResolvedPalette {
        let secondary = background.mixed(with: foreground, amount: 0.78)
        return MarkdownResolvedPalette(
            bodyText: foreground,
            headingText: foreground,
            strongText: foreground,
            secondaryText: secondary,
            link: linkColor(background: background, foreground: foreground),
            inlineCodeText: foreground,
            inlineCodeBackground: background.mixed(with: foreground, amount: 0.10),
            codeBackground: background.mixed(with: foreground, amount: 0.10),
            codeHeaderBackground: background.mixed(with: foreground, amount: 0.18),
            codeText: foreground,
            codeHeaderText: secondary,
            quoteBar: background.mixed(with: foreground, amount: 0.55),
            quoteText: secondary,
            divider: background.mixed(with: foreground, amount: 0.24),
            tableHeaderText: foreground,
            tableHeaderBackground: background.mixed(with: foreground, amount: 0.14),
            tableDivider: background.mixed(with: foreground, amount: 0.28)
        )
    }

    private static func linkColor(
        background: LimeColorValue,
        foreground: LimeColorValue
    ) -> LimeColorValue {
        if background.relativeLuminance < 0.5 {
            return LimeColorValue(
                red: foreground.red * 0.58,
                green: foreground.green * 0.78,
                blue: foreground.blue,
                alpha: foreground.alpha
            )
        }
        return LimeColorValue(
            red: min(1, foreground.red * 2),
            green: min(1, foreground.green * 5),
            blue: min(1, foreground.blue * 8),
            alpha: foreground.alpha
        )
    }
}
