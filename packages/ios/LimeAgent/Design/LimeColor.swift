import SwiftUI
import UIKit

enum LimeColorScheme: String, CaseIterable, Sendable {
    case light
    case dark
}

struct LimeColorValue: Equatable, Sendable {
    let red: CGFloat
    let green: CGFloat
    let blue: CGFloat
    let alpha: CGFloat

    init(hex: UInt32, alpha: CGFloat = 1) {
        self.init(
            red: CGFloat((hex >> 16) & 0xFF) / 255,
            green: CGFloat((hex >> 8) & 0xFF) / 255,
            blue: CGFloat(hex & 0xFF) / 255,
            alpha: alpha
        )
    }

    init(red: CGFloat, green: CGFloat, blue: CGFloat, alpha: CGFloat = 1) {
        self.red = red
        self.green = green
        self.blue = blue
        self.alpha = alpha
    }

    func withAlpha(_ alpha: CGFloat) -> LimeColorValue {
        LimeColorValue(red: red, green: green, blue: blue, alpha: alpha)
    }

    func mixed(with other: LimeColorValue, amount: CGFloat) -> LimeColorValue {
        let ratio = min(max(amount, 0), 1)
        let inverse = 1 - ratio
        return LimeColorValue(
            red: red * inverse + other.red * ratio,
            green: green * inverse + other.green * ratio,
            blue: blue * inverse + other.blue * ratio,
            alpha: alpha * inverse + other.alpha * ratio
        )
    }

    /// Returns an opaque color after compositing this color over `background`.
    func composited(over background: LimeColorValue) -> LimeColorValue {
        let backgroundAlpha = background.alpha
        let resultAlpha = alpha + backgroundAlpha * (1 - alpha)
        guard resultAlpha > 0 else {
            return LimeColorValue(red: 0, green: 0, blue: 0, alpha: 0)
        }
        func channel(_ foreground: CGFloat, _ backdrop: CGFloat) -> CGFloat {
            (foreground * alpha + backdrop * backgroundAlpha * (1 - alpha)) / resultAlpha
        }
        return LimeColorValue(
            red: channel(red, background.red),
            green: channel(green, background.green),
            blue: channel(blue, background.blue),
            alpha: resultAlpha
        )
    }

    var relativeLuminance: Double {
        func linear(_ component: CGFloat) -> Double {
            let value = Double(component)
            return value <= 0.04045
                ? value / 12.92
                : pow((value + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(red)
            + 0.7152 * linear(green)
            + 0.0722 * linear(blue)
    }

    func contrastRatio(with other: LimeColorValue) -> Double {
        let first = relativeLuminance
        let second = other.relativeLuminance
        let lighter = max(first, second)
        let darker = min(first, second)
        return (lighter + 0.05) / (darker + 0.05)
    }

    var uiColor: UIColor {
        UIColor(
            red: red,
            green: green,
            blue: blue,
            alpha: alpha
        )
    }
}

struct LimeColorPair: Equatable, Sendable {
    let light: LimeColorValue
    let dark: LimeColorValue

    init(light: LimeColorValue, dark: LimeColorValue) {
        self.light = light
        self.dark = dark
    }

    init(
        light: UInt32,
        lightAlpha: CGFloat = 1,
        dark: UInt32,
        darkAlpha: CGFloat = 1
    ) {
        self.light = LimeColorValue(hex: light, alpha: lightAlpha)
        self.dark = LimeColorValue(hex: dark, alpha: darkAlpha)
    }

    func value(for scheme: LimeColorScheme) -> LimeColorValue {
        switch scheme {
        case .light:
            return light
        case .dark:
            return dark
        }
    }

    var color: Color {
        Color(uiColor: UIColor { traits in
            let value = traits.userInterfaceStyle == .dark ? dark : light
            return value.uiColor
        })
    }
}
