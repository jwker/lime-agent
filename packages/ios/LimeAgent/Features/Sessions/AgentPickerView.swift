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
                .limeFont(13)
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("正在加载 Agent")
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .limeFont(15)
                        .foregroundStyle(LimeTheme.danger)
                        .padding(.top, 1)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(failure.message)
                            .limeFont(14)
                            .foregroundStyle(LimeTheme.ink)
                            .fixedSize(horizontal: false, vertical: true)
                        if let hint = failure.hint, !hint.isEmpty {
                            Text(hint)
                                .limeFont(12)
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
                        .limeFont(14, weight: .semibold)
                        .foregroundStyle(LimeTheme.accentForeground)
                        .multilineTextAlignment(.center)
                        .padding(.vertical, 6)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 38)
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
            }
            .padding(16)
            .limeGlassCard(cornerRadius: 22)
            .limeReadableWidth(LimeLayout.formMaxWidth)
            .padding(.horizontal, 16)
            .padding(.top, 12)
        }
    }

    private var emptyView: some View {
        ScrollView {
            VStack(spacing: 8) {
                Image(systemName: "square.grid.2x2")
                    .limeFont(27, weight: .medium)
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 62, height: 62)
                    .limeGlassCard(cornerRadius: 20)
                    .padding(.bottom, 6)
                    .accessibilityHidden(true)

                Text("还没有 Agent")
                    .limeFont(17, weight: .bold)
                    .foregroundStyle(LimeTheme.ink)

                Text("创建一个 Agent，设置模型、提示词与可用工具。")
                    .limeFont(13)
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
                    .lineSpacing(3)

                Button {
                    home.goToAgents()
                } label: {
                    Text("前往 Agents")
                        .limeFont(15, weight: .semibold)
                        .foregroundStyle(LimeTheme.accentForeground)
                        .padding(.vertical, 8)
                        .frame(minHeight: 46)
                        .padding(.horizontal, 18)
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .padding(.top, 10)
            }
            .limeReadableWidth(560)
            .padding(.horizontal, 34)
            .padding(.top, 48)
            .padding(.bottom, 30)
        }
    }

    private func agentList(_ agents: [AgentSummary]) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                Text("选一个 Agent 开始新会话")
                    .limeFont(13)
                    .foregroundStyle(LimeTheme.ink2)
                    .padding(.horizontal, 4)

                VStack(spacing: 0) {
                    ForEach(Array(agents.enumerated()), id: \.element.id) { index, agent in
                        if index > 0 {
                            Divider()
                                .overlay(LimeTheme.line)
                        }
                        AgentSummaryRow(agent: agent) {
                            home.selectAgent(agent)
                        }
                    }
                }
                .limeGlassCard(cornerRadius: 22)
            }
            .limeReadableWidth(840)
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
    }
}
