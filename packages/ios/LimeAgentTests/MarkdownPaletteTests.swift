import Foundation
import Testing
@testable import LimeAgent

@Suite("Markdown color palette")
struct MarkdownPaletteTests {
    @Test func colorContrastUtilityMatchesKnownRatios() {
        let white = LimeColorValue(hex: 0xFFFFFF)
        let black = LimeColorValue(hex: 0x000000)
        #expect(abs(white.contrastRatio(with: black) - 21) < 0.01)
        #expect(abs(white.contrastRatio(with: white) - 1) < 0.01)

        let mixed = black.mixed(with: white, amount: 0.5)
        #expect(abs(mixed.red - 0.5) < 0.001)
        #expect(abs(mixed.green - 0.5) < 0.001)
        #expect(abs(mixed.blue - 0.5) < 0.001)
    }

    @Test func standardPaletteUsesReadableLinkTokenInBothSchemes() {
        for scheme in LimeColorScheme.allCases {
            let resolved = MarkdownColorPalette.standard.resolved(for: scheme)
            let background = LimeTheme.backgroundToken.value(for: scheme)
            let link = LimeTheme.linkToken.value(for: scheme)
            #expect(resolved.link == link)
            #expect(link.contrastRatio(with: background) >= 4.5)
            #expect(resolved.bodyText == LimeTheme.inkToken.value(for: scheme))
            #expect(resolved.secondaryText == LimeTheme.ink2Token.value(for: scheme))
        }
    }

    @Test func userBubblePaletteDerivesReadableColorsFromAccentTokens() {
        for scheme in LimeColorScheme.allCases {
            let background = LimeTheme.accentToken.value(for: scheme)
            let foreground = LimeTheme.accentForegroundToken.value(for: scheme)
            let palette = MarkdownColorPalette.userBubble.resolved(for: scheme)

            #expect(palette.bodyText == foreground)
            #expect(palette.headingText == foreground)
            #expect(palette.strongText == foreground)

            for text in [
                palette.bodyText,
                palette.headingText,
                palette.strongText,
                palette.secondaryText,
                palette.link,
                palette.quoteText,
                palette.tableHeaderText,
            ] {
                #expect(text.contrastRatio(with: background) >= 4.5)
            }

            #expect(
                palette.inlineCodeText.contrastRatio(with: palette.inlineCodeBackground) >= 4.5
            )
            #expect(palette.codeText.contrastRatio(with: palette.codeBackground) >= 4.5)
            #expect(palette.codeText.contrastRatio(with: palette.codeHeaderBackground) >= 4.5)
            #expect(
                palette.codeHeaderText.contrastRatio(with: palette.codeHeaderBackground) >= 4.5
            )
            #expect(
                palette.tableHeaderText.contrastRatio(with: palette.tableHeaderBackground) >= 4.5
            )

            #expect(palette.quoteBar.contrastRatio(with: background) >= 3)
            #expect(palette.divider.contrastRatio(with: background) >= 1.3)
            #expect(palette.tableDivider.contrastRatio(with: background) >= 1.3)
            #expect(palette.inlineCodeBackground.contrastRatio(with: background) >= 1.15)
            #expect(palette.codeBackground.contrastRatio(with: background) >= 1.1)
            #expect(palette.codeHeaderBackground.contrastRatio(with: background) >= 1.15)
            #expect(palette.tableHeaderBackground.contrastRatio(with: background) >= 1.15)
        }
    }

    @Test func userBubbleLinkIsDerivedSolelyFromBubbleColors() {
        let darkBubble = MarkdownUserBubblePalette.derive(
            background: LimeColorValue(hex: 0x161615),
            foreground: LimeColorValue(hex: 0xFBFBFA)
        )
        let darkBubbleWithAlternateForeground = MarkdownUserBubblePalette.derive(
            background: LimeColorValue(hex: 0x161615),
            foreground: LimeColorValue(hex: 0xE0E0E0)
        )
        #expect(darkBubble.link != darkBubble.bodyText)
        #expect(darkBubble.link != darkBubbleWithAlternateForeground.link)

        let lightBubble = MarkdownUserBubblePalette.derive(
            background: LimeColorValue(hex: 0xF4F3EE),
            foreground: LimeColorValue(hex: 0x111110)
        )
        #expect(lightBubble.link != lightBubble.bodyText)
        #expect(lightBubble.link.contrastRatio(with: lightBubble.bodyText) > 1)
    }

    @Test func userBubblePaletteDiffersBetweenLightAndDarkSchemes() {
        let light = MarkdownColorPalette.userBubble.resolved(for: .light)
        let dark = MarkdownColorPalette.userBubble.resolved(for: .dark)
        #expect(light != dark)
        #expect(light.link != dark.link)
        #expect(light.bodyText != dark.bodyText)
    }
}
