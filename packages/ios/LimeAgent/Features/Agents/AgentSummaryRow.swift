import SwiftUI

struct AgentSummaryRow: View {
    let agent: AgentSummary
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                AgentAvatarView(agentId: agent.id)

                VStack(alignment: .leading, spacing: 3) {
                    Text(agent.name)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(LimeTheme.ink)
                        .lineLimit(1)
                    if !agent.description.isEmpty {
                        Text(agent.description)
                            .font(.system(size: 12.5))
                            .foregroundStyle(LimeTheme.ink2)
                            .lineLimit(2)
                    }
                }

                Spacer(minLength: 8)

                Text(agent.model)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(LimeTheme.ink2)
                    .lineLimit(1)
                    .padding(.horizontal, 8)
                    .frame(height: 22)
                    .background(
                        RoundedRectangle(cornerRadius: 8, style: .continuous)
                            .fill(LimeTheme.chipBackground)
                    )

                Image(systemName: "chevron.right")
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(LimeTheme.ink3)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(minHeight: 62)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
    }
}
