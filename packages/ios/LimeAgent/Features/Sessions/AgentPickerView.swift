import SwiftUI

struct AgentPickerView: View {
    let model: AgentPickerModel
    let home: HomeModel
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ZStack {
                LimeAmbientBackground()
                content
            }
            .navigationTitle("选择 Agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("取消") {
                        dismiss()
                    }
                }
            }
        }
        .presentationDragIndicator(.visible)
        .presentationDetents([.medium, .large])
        .task { await model.load() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            loadingView
        case .failed(let failure):
            failedView(failure)
        case .loaded(let agents):
            if agents.isEmpty {
                emptyView
            } else {
                agentList(agents)
            }
        }
    }

    private var loadingView: some View {
        VStack(spacing: 10) {
            ProgressView()
            Text("正在加载 Agent…")
                .font(.system(size: 13))
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 15))
                        .foregroundStyle(LimeTheme.danger)
                        .padding(.top, 1)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(failure.message)
                            .font(.system(size: 14))
                            .foregroundStyle(LimeTheme.ink)
                            .fixedSize(horizontal: false, vertical: true)
                        if let hint = failure.hint, !hint.isEmpty {
                            Text(hint)
                                .font(.system(size: 12))
                                .foregroundStyle(LimeTheme.ink2)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
                .accessibilityElement(children: .combine)

                Button {
                    home.launch { await model.load() }
                } label: {
                    Text("重试")
                        .font(.system(size: 14, weight: .semibold))
                        .frame(maxWidth: .infinity)
                        .frame(height: 38)
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
            }
            .padding(16)
            .limeGlassCard(cornerRadius: 22)
            .padding(.horizontal, 16)
            .padding(.top, 12)
        }
    }

    private var emptyView: some View {
        VStack(spacing: 8) {
            Image(systemName: "square.grid.2x2")
                .font(.system(size: 27, weight: .medium))
                .foregroundStyle(LimeTheme.ink2)
                .frame(width: 62, height: 62)
                .limeGlassCard(cornerRadius: 20)
                .padding(.bottom, 6)

            Text("还没有 Agent")
                .font(.system(size: 17, weight: .bold))
                .foregroundStyle(LimeTheme.ink)

            Text("创建一个 Agent，设置模型、提示词与可用工具。")
                .font(.system(size: 13))
                .foregroundStyle(LimeTheme.ink2)
                .multilineTextAlignment(.center)
                .lineSpacing(3)

            Button {
                home.goToAgents()
            } label: {
                Text("前往 Agents")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(height: 46)
                    .padding(.horizontal, 18)
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .padding(.top, 10)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .padding(.horizontal, 34)
        .padding(.bottom, 30)
    }

    private func agentList(_ agents: [AgentSummary]) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text("选一个 Agent 开始新会话")
                    .font(.system(size: 13))
                    .foregroundStyle(LimeTheme.ink2)
                    .padding(.horizontal, 4)

                VStack(spacing: 0) {
                    ForEach(Array(agents.enumerated()), id: \.element.id) { index, agent in
                        if index > 0 {
                            Divider()
                                .overlay(LimeTheme.line)
                        }
                        AgentPickerRow(agent: agent) {
                            home.selectAgent(agent)
                        }
                    }
                }
                .limeGlassCard(cornerRadius: 22)
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
    }
}

private struct AgentPickerRow: View {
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
