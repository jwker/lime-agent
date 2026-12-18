import SwiftUI

struct ChatSessionSidebarView: View {
    let model: SessionListModel
    let currentSessionId: String?
    let onNewSession: () -> Void
    let onSelectSession: (String) -> Void

    var body: some View {
        ZStack {
            LimeAmbientBackground()
            VStack(spacing: 0) {
                header
                content
            }
        }
        .task { await model.load() }
        .presentationDragIndicator(.visible)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("会话")
                .font(.system(size: 20, weight: .bold))
                .foregroundStyle(LimeTheme.ink)
                .frame(maxWidth: .infinity, alignment: .leading)

            Button(action: onNewSession) {
                HStack(spacing: 7) {
                    Image(systemName: "square.and.pencil")
                        .font(.system(size: 14, weight: .semibold))
                    Text("新建会话")
                }
                .font(.system(size: 15, weight: .semibold))
                .frame(maxWidth: .infinity)
                .frame(height: 44)
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .accessibilityLabel("新建会话")
        }
        .padding(.horizontal, 16)
        .padding(.top, 20)
        .padding(.bottom, 12)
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
                listView(sessions)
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
            LoadFailureCard(
                failure: failure,
                onRetry: { Task { await model.load() } }
            )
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

                Text("点上方“新建会话”，开始新的会话。")
                    .font(.system(size: 13))
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 32)
            .padding(.top, 56)
            .padding(.bottom, 40)
        }
        .refreshable { await model.refresh() }
    }

    private func listView(_ sessions: [ChatSessionSummary]) -> some View {
        ScrollView {
            LazyVStack(spacing: 10) {
                ForEach(sessions) { session in
                    Button {
                        onSelectSession(session.id)
                    } label: {
                        ChatSessionSidebarRow(
                            session: session,
                            isCurrent: session.id == currentSessionId
                        )
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(session.id == currentSessionId ? .isSelected : [])
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 4)
            .padding(.bottom, 24)
        }
        .refreshable { await model.refresh() }
    }
}

private struct ChatSessionSidebarRow: View {
    let session: ChatSessionSummary
    let isCurrent: Bool

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                Text(session.name)
                    .font(.system(size: 15, weight: .semibold))
                    .foregroundStyle(LimeTheme.ink)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)

                HStack(spacing: 7) {
                    Text(RelativeTime.format(session.createdAt))
                        .font(.system(size: 12.5))
                        .foregroundStyle(LimeTheme.ink2)

                    if session.running {
                        HStack(spacing: 5) {
                            PulsingDot()
                            Text("运行中")
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(LimeTheme.ok)
                        }
                    }
                }
            }

            Spacer(minLength: 8)

            if isCurrent {
                Image(systemName: "checkmark")
                    .font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(LimeTheme.accent)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .limeGlassCard(cornerRadius: 18)
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
    }
}
