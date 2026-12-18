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
                .font(.system(size: 13))
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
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
                    .font(.system(size: 27, weight: .medium))
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 62, height: 62)
                    .limeGlassCard(cornerRadius: 20)
                    .padding(.bottom, 6)

                Text("还没有 Agent")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(LimeTheme.ink)

                Text("请先在 Web 端创建 Agent，设置模型、提示词与可用工具。")
                    .font(.system(size: 13))
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
                    .lineSpacing(3)
            }
            .frame(maxWidth: .infinity)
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
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .refreshable { await model.refresh() }
    }
}
