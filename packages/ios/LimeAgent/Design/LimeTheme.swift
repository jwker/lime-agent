import SwiftUI
import UIKit

enum LimeTheme {
    static let backgroundToken = LimeColorPair(light: 0xF6F5F1, dark: 0x0E0E0D)
    static let inkToken = LimeColorPair(light: 0x1D1D1B, dark: 0xF4F3EE)
    static let ink2Token = LimeColorPair(light: 0x6F6E6A, dark: 0xA4A29C)
    static let ink3Token = LimeColorPair(light: 0xA1A09B, dark: 0x6C6A65)

    static let background = backgroundToken.color
    static let ink = inkToken.color
    static let ink2 = ink2Token.color
    static let ink3 = ink3Token.color

    static let glassStrong = dynamic(
        light: 0xFFFFFF, lightAlpha: 0.74,
        dark: 0x2A2A26, darkAlpha: 0.72
    )
    static let glassEdge = dynamic(
        light: 0xFFFFFF, lightAlpha: 0.66,
        dark: 0xFFFFFF, darkAlpha: 0.14
    )
    static let fieldBackground = dynamic(
        light: 0xFFFFFF, lightAlpha: 0.50,
        dark: 0xFFFFFF, darkAlpha: 0.07
    )
    static let readingCardLightHex: UInt32 = 0xFFFFFF
    static let readingCardDarkHex: UInt32 = 0x1C1C1A
    static let readingCardToken = LimeColorPair(
        light: readingCardLightHex,
        dark: readingCardDarkHex
    )
    static let readingCard = readingCardToken.color

    static let accentToken = LimeColorPair(light: 0x161615, dark: 0xF4F3EE)
    static let accentForegroundToken = LimeColorPair(light: 0xFBFBFA, dark: 0x111110)
    static let accent = accentToken.color
    static let accentForeground = accentForegroundToken.color
    static let linkToken = LimeColorPair(light: 0x1F6C9F, dark: 0x7CC4F5)
    static let link = linkToken.color
    static let danger = dynamic(light: 0xC23B34, dark: 0xFF6B60)
    static let ok = dynamic(light: 0x2F7D4F, dark: 0x63C98A)
    static let okBackground = dynamic(
        light: 0x2F7D4F, lightAlpha: 0.12,
        dark: 0x63C98A, darkAlpha: 0.14
    )
    static let lineToken = LimeColorPair(
        light: 0x1D1D1B, lightAlpha: 0.08,
        dark: 0xFFFFFF, darkAlpha: 0.09
    )
    static let line = lineToken.color
    static let chipBackgroundToken = LimeColorPair(
        light: 0x1D1D1B, lightAlpha: 0.06,
        dark: 0xFFFFFF, darkAlpha: 0.10
    )
    static let chipBackground = chipBackgroundToken.color
    static let noticeBackground = dynamic(
        light: 0xFBF3DB, lightAlpha: 0.78,
        dark: 0x7A5200, darkAlpha: 0.28
    )
    static let noticeForeground = dynamic(light: 0x7A5200, dark: 0xF2C76A)

    static let codeBackgroundToken = LimeColorPair(
        light: 0x1D1D1B, lightAlpha: 0.07,
        dark: 0xFFFFFF, darkAlpha: 0.08
    )
    static let inlineCodeBackgroundToken = LimeColorPair(
        light: 0x1D1D1B, lightAlpha: 0.02,
        dark: 0xFFFFFF, darkAlpha: 0.05
    )
    static let codeBackground = codeBackgroundToken.color
    static let codeHeaderBackgroundToken = LimeColorPair(
        light: 0x1D1D1B, lightAlpha: 0.11,
        dark: 0xFFFFFF, darkAlpha: 0.12
    )
    static let codeHeaderBackground = codeHeaderBackgroundToken.color
    static let codeForegroundToken = LimeColorPair(light: 0x2C2C29, dark: 0xDDDCD6)
    static let codeForeground = codeForegroundToken.color

    static let ambientTopLeft = dynamic(
        light: 0xE2ECDC, lightAlpha: 0.92,
        dark: 0x3E5434, darkAlpha: 0.38
    )
    static let ambientTopRight = dynamic(
        light: 0xEFE8DC, lightAlpha: 0.92,
        dark: 0x504634, darkAlpha: 0.30
    )
    static let ambientBottom = dynamic(
        light: 0xE6E8EE, lightAlpha: 0.65,
        dark: 0x343A46, darkAlpha: 0.38
    )

    private static func dynamic(
        light: UInt32,
        lightAlpha: CGFloat = 1,
        dark: UInt32,
        darkAlpha: CGFloat = 1
    ) -> Color {
        Color(uiColor: UIColor { traits in
            if traits.userInterfaceStyle == .dark {
                return UIColor(hex: dark, alpha: darkAlpha)
            }
            return UIColor(hex: light, alpha: lightAlpha)
        })
    }
}

private extension UIColor {
    convenience init(hex: UInt32, alpha: CGFloat) {
        let red = CGFloat((hex >> 16) & 0xFF) / 255
        let green = CGFloat((hex >> 8) & 0xFF) / 255
        let blue = CGFloat(hex & 0xFF) / 255
        self.init(red: red, green: green, blue: blue, alpha: alpha)
    }
}

struct LimeAmbientBackground: View {
    @AppStorage(LimeBackground.storageKey) private var backgroundKey = LimeBackground.defaultKey

    var body: some View {
        LimeBackgroundLayer(preset: LimeBackground.preset(for: backgroundKey))
            .ignoresSafeArea()
    }
}

struct LimeBrandBadge: View {
    var size: CGFloat = 64

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.2237, style: .continuous)
        Image("BrandLogo")
            .resizable()
            .scaledToFill()
            .frame(width: size, height: size)
            .clipShape(shape)
            .overlay(
                shape
                    .stroke(.white.opacity(0.12), lineWidth: 1)
            )
            .shadow(color: .black.opacity(0.22), radius: size * 0.28, x: 0, y: size * 0.20)
            .accessibilityHidden(true)
    }
}
