import SwiftUI

struct AgentsListView: View {
    let model: AgentsListModel
    let home: HomeModel

    var body: some View {
        content
            .task { await model.loadIfNeeded() }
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
                listView(agents)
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
            LoadFailureCard(failure: failure, onRetry: {
                home.launch { await model.load() }
            })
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
                    home.openAgentCreate()
                } label: {
                    Text("创建 Agent")
                        .limeFont(15, weight: .semibold)
                        .foregroundStyle(LimeTheme.accentForeground)
                        .padding(.vertical, 8)
                        .frame(minHeight: 46)
                        .padding(.horizontal, 18)
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .padding(.top, 10)
                .accessibilityLabel("创建 Agent")
            }
            .limeReadableWidth(560)
            .padding(.horizontal, 34)
            .padding(.top, 96)
            .padding(.bottom, 120)
        }
        .refreshable { await model.refresh() }
    }

    private func listView(_ agents: [AgentSummary]) -> some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(Array(agents.enumerated()), id: \.element.id) { index, agent in
                    if index > 0 {
                        Divider()
                            .overlay(LimeTheme.line)
                    }
                    AgentSummaryRow(agent: agent) {
                        home.openAgentDetail(agent)
                    }
                }
            }
            .limeGlassCard(cornerRadius: 22)
            .limeReadableWidth(840)
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .refreshable { await model.refresh() }
    }
}
