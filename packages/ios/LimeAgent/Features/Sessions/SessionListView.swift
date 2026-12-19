import SwiftUI

struct SessionListView: View {
    let model: SessionListModel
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
        case .loaded(let sessions):
            if sessions.isEmpty {
                emptyView
            } else {
                listView(model.groups)
            }
        }
    }

    private var loadingView: some View {
        ProgressView("正在加载会话…")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载会话", systemImage: "exclamationmark.triangle")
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
            .accessibilityLabel("重试加载会话")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var emptyView: some View {
        ScrollView {
            ContentUnavailableView {
                Label("还没有会话", systemImage: "bubble.left.and.bubble.right")
            } description: {
                Text("选择一个 Agent，开始第一段会话。会话会按时间保存在这里。")
            } actions: {
                Button("新建会话", systemImage: "plus") {
                    home.openAgentPicker()
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .accessibilityLabel("新建会话")
            }
            .containerRelativeFrame(.vertical)
        }
        .refreshable { await model.refresh() }
    }

    private func listView(_ groups: [SessionGroup]) -> some View {
        List {
            ForEach(Array(groups.enumerated()), id: \.element.id) { _, group in
                Section {
                    ForEach(group.sessions) { session in
                        SessionRow(session: session) {
                            home.openSession(session)
                        }
                    }
                } header: {
                    if let title = group.title {
                        Text(title)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .refreshable { await model.refresh() }
    }
}

private struct SessionRow: View {
    let session: ChatSessionSummary
    let action: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        Button(action: action) {
            Group {
                if usesExpandedLayout {
                    VStack(alignment: .leading, spacing: 8) {
                        HStack(alignment: .top, spacing: 12) {
                            AgentAvatarView(agentId: session.agent.id, icon: session.agent.icon)
                            textStack(expanded: true)
                            Spacer(minLength: 0)
                            if !session.running {
                                chevron
                            }
                        }
                        if session.running {
                            runningBadge
                        }
                    }
                } else {
                    HStack(spacing: 12) {
                        AgentAvatarView(agentId: session.agent.id, icon: session.agent.icon)
                        textStack(expanded: false)
                        Spacer(minLength: 8)
                        if session.running {
                            runningBadge
                        } else {
                            chevron
                        }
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
        .accessibilityValue(session.running ? "运行中" : "")
        .accessibilityHint("打开会话")
    }

    private var usesExpandedLayout: Bool {
        dynamicTypeSize.isAccessibilitySize
            || dynamicTypeSize == .xLarge
            || dynamicTypeSize == .xxLarge
            || dynamicTypeSize == .xxxLarge
    }

    private func textStack(expanded: Bool) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(session.name)
                .limeFont(15, weight: .semibold)
                .foregroundStyle(LimeTheme.ink)
                .lineLimit(expanded ? nil : 1)
                .fixedSize(horizontal: false, vertical: expanded)
            Text("\(session.agent.name) · \(RelativeTime.format(session.createdAt))")
                .limeFont(12.5)
                .foregroundStyle(LimeTheme.ink2)
                .lineLimit(expanded ? nil : 1)
                .fixedSize(horizontal: false, vertical: expanded)
        }
    }

    private var runningBadge: some View {
        HStack(spacing: 5) {
            PulsingDot()
            Text("运行中")
                .limeFont(11.5, weight: .semibold)
                .foregroundStyle(LimeTheme.ok)
        }
        .accessibilityHidden(true)
    }

    private var chevron: some View {
        Image(systemName: "chevron.right")
            .limeFont(13, weight: .medium)
            .foregroundStyle(LimeTheme.ink3)
            .accessibilityHidden(true)
    }

    private var accessibilityLabel: String {
        "\(session.name)，Agent \(session.agent.name)，\(RelativeTime.format(session.createdAt))"
    }
}
