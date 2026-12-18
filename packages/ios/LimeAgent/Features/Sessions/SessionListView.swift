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
        VStack(spacing: 10) {
            ProgressView()
            Text("正在加载会话…")
                .limeFont(13)
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("正在加载会话")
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
                Image(systemName: "bubble.left.and.bubble.right")
                    .limeFont(27, weight: .medium)
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 62, height: 62)
                    .limeGlassCard(cornerRadius: 20)
                    .padding(.bottom, 6)
                    .accessibilityHidden(true)

                Text("还没有会话")
                    .limeFont(17, weight: .bold)
                    .foregroundStyle(LimeTheme.ink)

                Text("选择一个 Agent，开始第一段会话。会话会按时间保存在这里。")
                    .limeFont(13)
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
                    .lineSpacing(3)

                Button {
                    home.openAgentPicker()
                } label: {
                    HStack(spacing: 7) {
                        Image(systemName: "plus")
                            .limeFont(14, weight: .semibold)
                        Text("新建会话")
                    }
                    .limeFont(15, weight: .semibold)
                    .foregroundStyle(LimeTheme.accentForeground)
                    .padding(.vertical, 8)
                    .frame(minHeight: 46)
                    .padding(.horizontal, 18)
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .padding(.top, 10)
                .accessibilityLabel("新建会话")
            }
            .limeReadableWidth(560)
            .padding(.horizontal, 34)
            .padding(.top, 96)
            .padding(.bottom, 120)
        }
        .refreshable { await model.refresh() }
    }

    private func listView(_ groups: [SessionGroup]) -> some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 0) {
                ForEach(groups) { group in
                    Text(group.title)
                        .limeFont(12, weight: .semibold)
                        .foregroundStyle(LimeTheme.ink2)
                        .padding(.horizontal, 6)
                        .padding(.top, 14)
                        .padding(.bottom, 8)

                    VStack(spacing: 0) {
                        ForEach(Array(group.sessions.enumerated()), id: \.element.id) { index, session in
                            if index > 0 {
                                Divider()
                                    .overlay(LimeTheme.line)
                            }
                            SessionRow(session: session) {
                                home.openSession(session)
                            }
                        }
                    }
                    .limeGlassCard(cornerRadius: 22)
                }
            }
            .limeReadableWidth(840)
            .padding(.horizontal, 16)
            .padding(.top, 4)
            .padding(.bottom, 24)
        }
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
            .padding(.horizontal, 14)
            .padding(.vertical, 12)
            .frame(maxWidth: .infinity, minHeight: 62, alignment: .leading)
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
