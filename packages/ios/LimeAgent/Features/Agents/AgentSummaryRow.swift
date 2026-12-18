import SwiftUI

struct AgentSummaryRow: View {
    let agent: AgentSummary
    let action: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Button(action: action) {
            Group {
                if dynamicTypeSize.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .top, spacing: 12) {
                            AgentAvatarView(agentId: agent.id, icon: agent.icon)
                            textStack(expanded: true)
                            Spacer(minLength: 0)
                            chevron
                        }
                        modelChip(fixedWidth: false)
                    }
                } else {
                    ViewThatFits(in: .horizontal) {
                        HStack(spacing: 12) {
                            AgentAvatarView(agentId: agent.id, icon: agent.icon)
                            textStack(expanded: false)
                            Spacer(minLength: 8)
                            modelChip(fixedWidth: true)
                            chevron
                        }
                        VStack(alignment: .leading, spacing: 8) {
                            HStack(spacing: 12) {
                                AgentAvatarView(agentId: agent.id, icon: agent.icon)
                                textStack(expanded: false)
                                Spacer(minLength: 8)
                                chevron
                            }
                            modelChip(fixedWidth: true)
                                .padding(.leading, 50)
                        }
                    }
                }
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 62, alignment: .leading)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityHint("查看 Agent 详情")
    }

    private func textStack(expanded: Bool) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(agent.name)
                .limeFont(15, weight: .semibold)
                .foregroundStyle(LimeTheme.ink)
                .lineLimit(expanded ? nil : 1)
                .fixedSize(horizontal: false, vertical: expanded)
            if !agent.description.isEmpty {
                Text(agent.description)
                    .limeFont(12.5)
                    .foregroundStyle(LimeTheme.ink2)
                    .lineLimit(expanded ? nil : 2)
                    .fixedSize(horizontal: false, vertical: expanded)
            }
        }
    }

    private func modelChip(fixedWidth: Bool) -> some View {
        Text(agent.model)
            .limeFont(11, weight: .semibold)
            .foregroundStyle(LimeTheme.ink2)
            .lineLimit(dynamicTypeSize.isAccessibilitySize ? 2 : 1)
            .fixedSize(horizontal: fixedWidth, vertical: fixedWidth)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .frame(minHeight: 22)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(LimeTheme.chipBackground)
            )
    }

    private var chevron: some View {
        Image(systemName: "chevron.right")
            .limeFont(13, weight: .medium)
            .foregroundStyle(LimeTheme.ink3)
            .accessibilityHidden(true)
    }

    private var accessibilityLabel: String {
        var parts = [agent.name]
        if !agent.description.isEmpty {
            parts.append(agent.description)
        }
        parts.append("模型 \(agent.model)")
        return parts.joined(separator: "，")
    }
}
