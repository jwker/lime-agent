import SwiftUI

enum LimeBackgroundKind: Sendable {
    case ambient
    case gradient
    case solid
}

enum LimeBackgroundDirection: Sendable {
    case toTop
    case toRight
}

struct LimeBackgroundPreset: Identifiable, Equatable, Sendable {
    let id: String
    let name: String
    let rule: String
    let kind: LimeBackgroundKind
    let colors: [UInt32]
    let direction: LimeBackgroundDirection
    let adaptsToDarkAppearance: Bool

    init(
        id: String,
        name: String,
        rule: String,
        kind: LimeBackgroundKind,
        colors: [UInt32] = [],
        direction: LimeBackgroundDirection = .toTop,
        adaptsToDarkAppearance: Bool = true
    ) {
        self.id = id
        self.name = name
        self.rule = rule
        self.kind = kind
        self.colors = colors
        self.direction = direction
        self.adaptsToDarkAppearance = adaptsToDarkAppearance
    }
}

enum LimeBackground {
    static let storageKey = "lime.background"
    static let defaultKey = "ambient"

    static let ambientPreset = LimeBackgroundPreset(
        id: "ambient",
        name: "微光",
        rule: "原生渐变",
        kind: .ambient
    )

    static let gradientPresets: [LimeBackgroundPreset] = [
        ambientPreset,
        .init(
            id: "mist", name: "晨雾", rule: "下到上渐弱", kind: .gradient,
            colors: [0x3F6455, 0x9DB6A6, 0xF5F4EF], direction: .toTop
        ),
        .init(
            id: "teal", name: "湖蓝", rule: "下到上渐弱", kind: .gradient,
            colors: [0x2F6460, 0x8FBDB6, 0xF4F8F8], direction: .toTop
        ),
        .init(
            id: "dusk", name: "暮霞", rule: "下到上渐弱", kind: .gradient,
            colors: [0x9D5B47, 0xE2B49C, 0xFBF4EE], direction: .toTop
        ),
        .init(
            id: "sand", name: "沙丘", rule: "下到上渐弱", kind: .gradient,
            colors: [0x8A7250, 0xD3BF98, 0xF8F5EE], direction: .toTop
        ),
        .init(
            id: "slate", name: "岩灰", rule: "下到上渐弱", kind: .gradient,
            colors: [0x4F5666, 0xB3BAC7, 0xF5F6F8], direction: .toTop
        ),
        .init(
            id: "wisteria", name: "紫藤", rule: "下到上渐弱", kind: .gradient,
            colors: [0x6B4F82, 0xC1A5CE, 0xF9F4F8], direction: .toTop
        ),
        .init(
            id: "forest", name: "松林", rule: "下到上渐弱", kind: .gradient,
            colors: [0x2F5A3C, 0x8FB495, 0xF2F7F2], direction: .toTop
        ),
        .init(
            id: "ocean", name: "深海", rule: "下到上渐弱", kind: .gradient,
            colors: [0x274A78, 0x93B0D4, 0xF1F6FB], direction: .toTop
        ),
        .init(
            id: "rose", name: "玫瑰", rule: "下到上渐弱", kind: .gradient,
            colors: [0x9C5566, 0xDCAAB5, 0xFBF3F4], direction: .toTop
        ),
        .init(
            id: "cocoa", name: "可可", rule: "下到上渐弱", kind: .gradient,
            colors: [0x6E5140, 0xC0A795, 0xF8F4EF], direction: .toTop
        ),
        .init(
            id: "sky", name: "晴空", rule: "左到右渐弱", kind: .gradient,
            colors: [0x4F7AB8, 0xAEC7E8, 0xF3F7FC], direction: .toRight
        ),
        .init(
            id: "lime", name: "青柠", rule: "左到右渐弱", kind: .gradient,
            colors: [0x6F8746, 0xC3CF9C, 0xF7F8EF], direction: .toRight
        ),
        .init(
            id: "mint", name: "薄荷", rule: "左到右渐弱", kind: .gradient,
            colors: [0x3F8375, 0xA3CFC4, 0xF4FAF8], direction: .toRight
        ),
        .init(
            id: "amber", name: "琥珀", rule: "左到右渐弱", kind: .gradient,
            colors: [0xC08A3E, 0xE8C993, 0xFBF6EC], direction: .toRight
        ),
        .init(
            id: "coral", name: "珊瑚", rule: "左到右渐弱", kind: .gradient,
            colors: [0xC46F5C, 0xE6B3A6, 0xFCF4F1], direction: .toRight
        ),
        .init(
            id: "indigo", name: "靛蓝", rule: "左到右渐弱", kind: .gradient,
            colors: [0x4A55A0, 0xA7AED6, 0xF3F4FB], direction: .toRight
        ),
        .init(
            id: "graphite", name: "石墨", rule: "左到右渐弱", kind: .gradient,
            colors: [0x54585F, 0xB3B6BC, 0xF5F5F6], direction: .toRight
        ),
        .init(
            id: "lavender", name: "薰衣草", rule: "左到右渐弱", kind: .gradient,
            colors: [0x7C6BB0, 0xC2B9DD, 0xF6F4FB], direction: .toRight
        ),
    ]

    static let solidPresets: [LimeBackgroundPreset] = [
        .init(id: "solid-ivory", name: "米白", rule: "纯色", kind: .solid, colors: [0xF5F4EF]),
        .init(id: "solid-fog", name: "雾灰", rule: "纯色", kind: .solid, colors: [0xE9ECEF]),
        .init(id: "solid-celadon", name: "青瓷", rule: "纯色", kind: .solid, colors: [0xDCEBE4]),
        .init(id: "solid-sky", name: "浅蓝", rule: "纯色", kind: .solid, colors: [0xDFE9F2]),
        .init(id: "solid-sand", name: "暖沙", rule: "纯色", kind: .solid, colors: [0xF1E7D6]),
        .init(id: "solid-apricot", name: "杏粉", rule: "纯色", kind: .solid, colors: [0xF5E3DD]),
        .init(id: "solid-lavender", name: "淡紫", rule: "纯色", kind: .solid, colors: [0xE8E3F3]),
        .init(id: "solid-mint", name: "青绿", rule: "纯色", kind: .solid, colors: [0xE2F0E9]),
        .init(
            id: "solid-card-light", name: "白卡", rule: "纯色", kind: .solid,
            colors: [LimeTheme.readingCardLightHex],
            adaptsToDarkAppearance: false
        ),
        .init(
            id: "solid-card-dark", name: "黑卡", rule: "纯色", kind: .solid,
            colors: [LimeTheme.readingCardDarkHex],
            adaptsToDarkAppearance: false
        ),
    ]

    static let allPresets: [LimeBackgroundPreset] = gradientPresets + solidPresets

    static func preset(for key: String) -> LimeBackgroundPreset {
        allPresets.first { $0.id == key } ?? ambientPreset
    }

    static func isReadingCardBackground(
        _ key: String,
        scheme: LimeColorScheme
    ) -> Bool {
        let preset = preset(for: key)
        guard preset.kind == .solid, let hex = preset.colors.first else {
            return false
        }
        let cardHex = scheme == .dark
            ? LimeTheme.readingCardDarkHex
            : LimeTheme.readingCardLightHex
        return hex == cardHex
    }

    static func matchesReadingCard(
        _ key: String,
        colorScheme: ColorScheme
    ) -> Bool {
        isReadingCardBackground(
            key,
            scheme: colorScheme == .dark ? .dark : .light
        )
    }
}

struct LimeBackgroundLayer: View {
    let preset: LimeBackgroundPreset
    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        GeometryReader { proxy in
            switch preset.kind {
            case .ambient:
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
            case .gradient:
                LinearGradient(
                    gradient: Gradient(stops: gradientStops),
                    startPoint: preset.direction == .toTop ? .bottom : .leading,
                    endPoint: preset.direction == .toTop ? .top : .trailing
                )
            case .solid:
                resolvedColor(preset.colors.first ?? 0xF6F5F1, darkBlend: 0.80)
            }
        }
    }

    private var gradientStops: [Gradient.Stop] {
        let positions: [CGFloat] = [0, 0.52, 1]
        return zip(preset.colors, positions).map { hex, position in
            Gradient.Stop(
                color: resolvedColor(hex, darkBlend: 0.72),
                location: position
            )
        }
    }

    private func resolvedColor(_ hex: UInt32, darkBlend: CGFloat) -> Color {
        let color = components(hex)
        guard colorScheme == .dark, preset.adaptsToDarkAppearance else {
            return Color(uiColor: LimeColorValue(
                red: color.r,
                green: color.g,
                blue: color.b
            ).uiColor)
        }
        let base = components(0x0E0E0D)
        let weight = darkBlend
        return Color(uiColor: LimeColorValue(
            red: color.r * (1 - weight) + base.r * weight,
            green: color.g * (1 - weight) + base.g * weight,
            blue: color.b * (1 - weight) + base.b * weight
        ).uiColor)
    }

    private func components(_ hex: UInt32) -> (r: CGFloat, g: CGFloat, b: CGFloat) {
        (
            CGFloat((hex >> 16) & 0xFF) / 255,
            CGFloat((hex >> 8) & 0xFF) / 255,
            CGFloat(hex & 0xFF) / 255
        )
    }
}
