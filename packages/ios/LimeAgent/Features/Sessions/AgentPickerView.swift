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
        ProgressView("正在加载 Agent…")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载 Agents", systemImage: "exclamationmark.triangle")
        } description: {
            Text(
                [failure.message, failure.hint]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty }
                    .joined(separator: "\n")
            )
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

    private var emptyView: some View {
        ContentUnavailableView {
            Label("还没有 Agent", systemImage: "square.grid.2x2")
        } description: {
            Text("创建一个 Agent，设置模型、提示词与可用工具。")
        } actions: {
            Button("前往 Agents") {
                home.goToAgents()
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func agentList(_ agents: [AgentSummary]) -> some View {
        List {
            Section {
                ForEach(agents) { agent in
                    AgentSummaryRow(agent: agent) {
                        home.selectAgent(agent)
                    }
                }
            } header: {
                Text("选一个 Agent 开始新会话")
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
    }
}
