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
        ProgressView("正在加载 Agent…")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载 Agents", systemImage: "exclamationmark.triangle")
        } description: {
            Text(failureDescription(failure))
        } actions: {
            Button("重试") {
                home.launch { await model.load() }
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .accessibilityLabel("重试加载 Agents")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failureDescription(_ failure: LoadFailure) -> String {
        [failure.message, failure.hint]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
    }

    private var emptyView: some View {
        ScrollView {
            ContentUnavailableView {
                Label("还没有 Agent", systemImage: "square.grid.2x2")
            } description: {
                Text("创建一个 Agent，设置模型、提示词与可用工具。")
            } actions: {
                Button("创建 Agent") {
                    home.openAgentCreate()
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .accessibilityLabel("创建 Agent")
            }
            .containerRelativeFrame(.vertical)
        }
        .refreshable { await model.refresh() }
    }

    private func listView(_ agents: [AgentSummary]) -> some View {
        List {
            ForEach(agents) { agent in
                AgentSummaryRow(agent: agent) {
                    home.openAgentDetail(agent)
                }
                .listRowSeparator(.hidden)
            }
        }
        .listStyle(.insetGrouped)
        .environment(\.defaultMinListRowHeight, 36)
        .scrollContentBackground(.hidden)
        .contentMargins(.top, 0, for: .scrollContent)
        .refreshable { await model.refresh() }
    }
}
