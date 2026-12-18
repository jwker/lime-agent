import SwiftUI

struct AgentAvatarView: View {
    let agentId: String
    var size: CGFloat = 38

    private static let palettes: [(start: UInt32, end: UInt32)] = [
        (0xF3E7D3, 0xE4D0AF),
        (0xDCEBDC, 0xBFD8C3),
        (0xDCE6F2, 0xBCD0E8),
        (0xF2DFE6, 0xE3C3D0),
        (0xF4E3CD, 0xE9C9A4),
        (0xE8E1F3, 0xD3C7EA),
    ]

    var body: some View {
        let palette = Self.palettes[Self.paletteIndex(for: agentId)]
        ZStack {
            RoundedRectangle(cornerRadius: size * 0.316, style: .continuous)
                .fill(
                    LinearGradient(
                        colors: [
                            Color(hex: palette.start),
                            Color(hex: palette.end),
                        ],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
            Image(systemName: "sparkle")
                .font(.system(size: size * 0.5, weight: .semibold))
                .foregroundStyle(Color(hex: 0x23231F))
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }

    private static func paletteIndex(for id: String) -> Int {
        var hash: UInt32 = 2166136261
        for byte in id.utf8 {
            hash ^= UInt32(byte)
            hash = hash &* 16777619
        }
        return Int(hash % UInt32(palettes.count))
    }
}

private extension Color {
    init(hex: UInt32) {
        self.init(
            .sRGB,
            red: Double((hex >> 16) & 0xFF) / 255,
            green: Double((hex >> 8) & 0xFF) / 255,
            blue: Double(hex & 0xFF) / 255,
            opacity: 1
        )
    }
}
