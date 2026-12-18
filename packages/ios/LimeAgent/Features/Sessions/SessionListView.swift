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
        ScrollView {
            VStack(spacing: 8) {
                Image(systemName: "bubble.left.and.bubble.right")
                    .font(.system(size: 27, weight: .medium))
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 62, height: 62)
                    .limeGlassCard(cornerRadius: 20)
                    .padding(.bottom, 6)

                Text("还没有会话")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(LimeTheme.ink)

                Text("选择一个 Agent，开始第一段会话。会话会按时间保存在这里。")
                    .font(.system(size: 13))
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
                    .lineSpacing(3)

                Button {
                    home.openAgentPicker()
                } label: {
                    HStack(spacing: 7) {
                        Image(systemName: "plus")
                            .font(.system(size: 14, weight: .semibold))
                        Text("新建会话")
                    }
                    .font(.system(size: 15, weight: .semibold))
                    .frame(height: 46)
                    .padding(.horizontal, 18)
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .padding(.top, 10)
                .accessibilityLabel("新建会话")
            }
            .frame(maxWidth: .infinity)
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
                        .font(.system(size: 12, weight: .semibold))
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

    var body: some View {
        Button(action: action) {
            HStack(spacing: 12) {
                AgentAvatarView(agentId: session.agent.id)

                VStack(alignment: .leading, spacing: 3) {
                    Text(session.name)
                        .font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(LimeTheme.ink)
                        .lineLimit(1)
                    Text("\(session.agent.name) · \(RelativeTime.format(session.createdAt))")
                        .font(.system(size: 12.5))
                        .foregroundStyle(LimeTheme.ink2)
                        .lineLimit(1)
                }

                Spacer(minLength: 8)

                if session.running {
                    HStack(spacing: 5) {
                        PulsingDot()
                        Text("运行中")
                            .font(.system(size: 11.5, weight: .semibold))
                            .foregroundStyle(LimeTheme.ok)
                    }
                } else {
                    Image(systemName: "chevron.right")
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(LimeTheme.ink3)
                }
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

private struct PulsingDot: View {
    @State private var isPulsing = false

    var body: some View {
        ZStack {
            Circle()
                .fill(LimeTheme.okBackground)
                .frame(width: 16, height: 16)
                .scaleEffect(isPulsing ? 1.2 : 0.7)
                .opacity(isPulsing ? 0.3 : 1)
            Circle()
                .fill(LimeTheme.ok)
                .frame(width: 8, height: 8)
        }
        .frame(width: 16, height: 16)
        .onAppear {
            withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) {
                isPulsing = true
            }
        }
        .accessibilityHidden(true)
    }
}
