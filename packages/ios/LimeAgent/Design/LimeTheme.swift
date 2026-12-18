import SwiftUI
import UIKit

enum LimeTheme {
    static let background = dynamic(light: 0xF6F5F1, dark: 0x0E0E0D)
    static let ink = dynamic(light: 0x1D1D1B, dark: 0xF4F3EE)
    static let ink2 = dynamic(light: 0x6F6E6A, dark: 0xA4A29C)
    static let ink3 = dynamic(light: 0xA1A09B, dark: 0x6C6A65)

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

    static let accent = dynamic(light: 0x161615, dark: 0xF4F3EE)
    static let accentForeground = dynamic(light: 0xFBFBFA, dark: 0x111110)
    static let danger = dynamic(light: 0xC23B34, dark: 0xFF6B60)
    static let ok = dynamic(light: 0x2F7D4F, dark: 0x63C98A)
    static let okBackground = dynamic(
        light: 0x2F7D4F, lightAlpha: 0.12,
        dark: 0x63C98A, darkAlpha: 0.14
    )
    static let line = dynamic(
        light: 0x1D1D1B, lightAlpha: 0.08,
        dark: 0xFFFFFF, darkAlpha: 0.09
    )
    static let chipBackground = dynamic(
        light: 0x1D1D1B, lightAlpha: 0.06,
        dark: 0xFFFFFF, darkAlpha: 0.10
    )
    static let noticeBackground = dynamic(
        light: 0xFBF3DB, lightAlpha: 0.78,
        dark: 0x7A5200, darkAlpha: 0.28
    )
    static let noticeForeground = dynamic(light: 0x7A5200, dark: 0xF2C76A)

    static let codeBackground = dynamic(
        light: 0x1D1D1B, lightAlpha: 0.07,
        dark: 0xFFFFFF, darkAlpha: 0.08
    )
    static let codeForeground = dynamic(light: 0x2C2C29, dark: 0xDDDCD6)

    static let badgeTop = dynamic(light: 0x2F2F2B, dark: 0xF4F3EE)
    static let badgeBottom = dynamic(light: 0x141413, dark: 0xD9D8D1)
    static let badgeForeground = dynamic(light: 0xF7F6F2, dark: 0x141413)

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
    var body: some View {
        GeometryReader { proxy in
            ZStack {
                LimeTheme.background
                RadialGradient(
                    colors: [LimeTheme.ambientTopLeft, .clear],
                    center: UnitPoint(x: 0.12, y: 0.0),
                    startRadius: 0,
                    endRadius: proxy.size.width * 0.95
                )
                RadialGradient(
                    colors: [LimeTheme.ambientTopRight, .clear],
                    center: UnitPoint(x: 1.0, y: 0.12),
                    startRadius: 0,
                    endRadius: proxy.size.width * 0.85
                )
                RadialGradient(
                    colors: [LimeTheme.ambientBottom, .clear],
                    center: UnitPoint(x: 0.5, y: 1.0),
                    startRadius: 0,
                    endRadius: proxy.size.width * 0.95
                )
            }
        }
        .ignoresSafeArea()
    }
}

struct LimeBrandBadge: View {
    var size: CGFloat = 64

    var body: some View {
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.297, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [LimeTheme.badgeTop, LimeTheme.badgeBottom],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .overlay(
                    RoundedRectangle(cornerRadius: size * 0.297, style: .continuous)
                        .stroke(.white.opacity(0.20), lineWidth: 1)
                )
                .shadow(color: .black.opacity(0.22), radius: size * 0.28, x: 0, y: size * 0.20)
            Image(systemName: "sparkle")
                .font(.system(size: size * 0.47, weight: .semibold))
                .foregroundStyle(LimeTheme.badgeForeground)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}
