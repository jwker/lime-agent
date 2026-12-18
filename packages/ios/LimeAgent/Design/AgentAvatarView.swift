import SwiftUI

enum AgentIcon {
    enum InputValidation: Equatable, Sendable {
        case valid(String)
        case invalid(String)
    }

    struct PresetGroup: Equatable, Identifiable, Sendable {
        let label: String
        let icons: [String]

        var id: String { label }
    }

    static let defaultIcon = "🤖"
    static let fallbackPool = ["✨", "🧭", "🔍", "🧪", "🎯", "🌱", "⚡", "🧩"]

    // 与 Web 端 AGENT_ICON_PRESET_GROUPS 保持一致。
    static let presetGroups: [PresetGroup] = [
        PresetGroup(
            label: "通用",
            icons: ["🤖", "✨", "🧭", "🔍", "🎯", "⚡", "🧩", "💡"]
        ),
        PresetGroup(
            label: "工作",
            icons: ["💼", "📌", "📝", "📊", "📅", "✅", "🛠️", "📎"]
        ),
        PresetGroup(
            label: "人物",
            icons: ["👤", "👩", "👨", "🧑", "👩‍💻", "👨‍🔬", "🧑‍🎨", "🕵️"]
        ),
        PresetGroup(
            label: "动物",
            icons: ["🐶", "🐱", "🦊", "🐼", "🦉", "🐙", "🦄", "🐝"]
        ),
        PresetGroup(
            label: "自然",
            icons: ["🌱", "🌿", "🌳", "🌊", "🔥", "🌟", "🌙", "☀️"]
        ),
        PresetGroup(
            label: "物品",
            icons: ["📚", "🔧", "🔬", "🎨", "🎵", "🚀", "🧪", "🔖"]
        ),
    ]

    static func validateInput(_ raw: String) -> InputValidation {
        if raw.isEmpty {
            return .invalid("图标不能为空，请输入恰好 1 个 Emoji。")
        }
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty {
            return .invalid("图标不能只包含空白，请输入恰好 1 个 Emoji。")
        }
        if trimmed.count != 1 {
            return .invalid("图标只能包含恰好 1 个 Emoji，不能输入多个字符。")
        }
        return .valid(trimmed)
    }

    static func fallback(for agentId: String) -> String {
        var hash: UInt32 = 2166136261
        for byte in agentId.utf8 {
            hash ^= UInt32(byte)
            hash = hash &* 16777619
        }
        return fallbackPool[Int(hash % UInt32(fallbackPool.count))]
    }

    static func resolved(icon: String?, agentId: String) -> String {
        if let trimmed = icon?.trimmingCharacters(in: .whitespacesAndNewlines),
           !trimmed.isEmpty {
            return trimmed
        }
        return fallback(for: agentId)
    }
}

extension AgentSummary {
    var displayIcon: String {
        AgentIcon.resolved(icon: icon, agentId: id)
    }
}

extension AgentTarget {
    var displayIcon: String {
        AgentIcon.resolved(icon: icon, agentId: id)
    }
}

extension AgentConfig {
    var displayIcon: String {
        AgentIcon.resolved(icon: icon, agentId: id)
    }
}

struct AgentAvatarView: View {
    let agentId: String
    var icon: String? = nil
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
            Text(AgentIcon.resolved(icon: icon, agentId: agentId))
                .font(.system(size: size * 0.56))
                .lineLimit(1)
                .minimumScaleFactor(0.5)
                .frame(width: size, height: size)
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
