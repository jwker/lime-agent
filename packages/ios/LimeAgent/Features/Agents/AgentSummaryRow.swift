import SwiftUI

struct AgentSummaryRow: View {
    let agent: AgentSummary
    let action: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Button(action: action) {
            Group {
                if dynamicTypeSize.isAccessibilitySize {
                    HStack(alignment: .top, spacing: 12) {
                        AgentAvatarView(agentId: agent.id, icon: agent.icon)
                        textStack(expanded: true)
                        Spacer(minLength: 0)
                        chevron
                    }
                } else {
                    HStack(spacing: 12) {
                        AgentAvatarView(agentId: agent.id, icon: agent.icon)
                        textStack(expanded: false)
                        Spacer(minLength: 8)
                        chevron
                    }
                }
            }
            .padding(.vertical, 2)
            .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityHint(agent.actionHint)
    }

    private func textStack(expanded: Bool) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
                Text(agent.name)
                    .limeFont(15, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink)
                    .lineLimit(expanded ? nil : 1)
                    .fixedSize(horizontal: false, vertical: expanded)
                if let status = agent.readOnlyStatusText {
                    Text(status)
                        .limeFont(10.5, weight: .semibold)
                        .foregroundStyle(LimeTheme.ink2)
                        .padding(.horizontal, 6)
                        .padding(.vertical, 2)
                        .background(
                            Capsule()
                                .fill(LimeTheme.chipBackground)
                        )
                        .accessibilityHidden(true)
                }
            }
            if !agent.description.isEmpty {
                Text(agent.description)
                    .limeFont(12.5)
                    .foregroundStyle(LimeTheme.ink2)
                    .lineLimit(expanded ? nil : 2)
                    .fixedSize(horizontal: false, vertical: expanded)
            }
        }
    }

    private var chevron: some View {
        Image(systemName: "chevron.right")
            .limeFont(13, weight: .medium)
            .foregroundStyle(LimeTheme.ink3)
            .accessibilityHidden(true)
    }

    private var accessibilityLabel: String {
        var parts = [agent.name]
        if let status = agent.readOnlyStatusText {
            parts.append(status)
        }
        if !agent.description.isEmpty {
            parts.append(agent.description)
        }
        return parts.joined(separator: "，")
    }
}
