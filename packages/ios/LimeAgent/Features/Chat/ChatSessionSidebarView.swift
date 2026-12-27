import SwiftUI

struct ChatSessionSidebarView: View {
    let model: SessionListModel
    let currentSessionId: String?
    let onNewSession: () -> Void
    let onSelectSession: (String) -> Void
    let onCloneSession: (String) -> Void
    let onSessionDeleted: (ChatSessionSummary) -> Void

    @State private var renameTarget: ChatSessionSummary?
    @State private var renameDraft = ""
    @State private var deleteTarget: ChatSessionSummary?

    init(
        model: SessionListModel,
        currentSessionId: String?,
        onNewSession: @escaping () -> Void,
        onSelectSession: @escaping (String) -> Void,
        onCloneSession: @escaping (String) -> Void,
        onSessionDeleted: @escaping (ChatSessionSummary) -> Void = { _ in }
    ) {
        self.model = model
        self.currentSessionId = currentSessionId
        self.onNewSession = onNewSession
        self.onSelectSession = onSelectSession
        self.onCloneSession = onCloneSession
        self.onSessionDeleted = onSessionDeleted
    }

    var body: some View {
        NavigationStack {
            ZStack {
                LimeAmbientBackground()
                content
            }
            .navigationTitle("会话")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        onNewSession()
                    } label: {
                        Label("新建会话", systemImage: "square.and.pencil")
                    }
                    .accessibilityLabel("新建会话")
                }
            }
        }
        .task { await model.load() }
        .presentationDragIndicator(.visible)
        .sessionRenamePrompt(
            model: model,
            target: $renameTarget,
            draft: $renameDraft
        )
        .confirmationDialog(
            "删除会话？",
            isPresented: Binding(
                get: { deleteTarget != nil },
                set: { visible in
                    if !visible { deleteTarget = nil }
                }
            ),
            titleVisibility: .visible,
            presenting: deleteTarget
        ) { session in
            Button("删除", role: .destructive) {
                performDelete(session)
            }
            .accessibilityLabel("确认删除会话")
            Button("取消", role: .cancel) {
                deleteTarget = nil
            }
        } message: { session in
            Text("删除会话「\(session.name)」？会话将移到回收站，可在回收站中恢复。")
        }
        .alert(
            "删除会话失败",
            isPresented: Binding(
                get: { model.deleteError != nil },
                set: { visible in
                    if !visible { model.clearDeleteError() }
                }
            ),
            presenting: model.deleteError
        ) { _ in
            Button("好", role: .cancel) {
                model.clearDeleteError()
            }
        } message: { failure in
            Text(failure.displayText)
        }
    }

    private func performDelete(_ session: ChatSessionSummary) {
        deleteTarget = nil
        Task { @MainActor in
            // 等待系统确认弹窗完成收起后再展示错误弹窗，避免被正在关闭的弹窗吞掉。
            try? await Task.sleep(for: .milliseconds(300))
            let succeeded = await model.deleteSession(session)
            if succeeded {
                onSessionDeleted(session)
            }
        }
    }

    private func beginRename(_ session: ChatSessionSummary) {
        renameDraft = session.name
        renameTarget = session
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
        ProgressView("正在加载会话…")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载会话", systemImage: "exclamationmark.triangle")
        } description: {
            Text(failure.displayText)
        } actions: {
            Button("重试") {
                Task { await model.load() }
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
                Text("点右上角“新建会话”，开始新的会话。")
            } actions: {
                Button("新建会话", systemImage: "plus") {
                    onNewSession()
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .accessibilityLabel("新建会话")
            }
            .containerRelativeFrame(.vertical)
        }
        .refreshable { await model.refresh() }
    }

    private func listView(_ sessions: [ChatSessionSummary]) -> some View {
        List {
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
                .accessibilityLabel(
                    session.agent.isDirectModel
                        ? "\(session.agent.name)，\(session.name)，\(RelativeTime.format(session.createdAt))"
                        : "\(session.name)，\(RelativeTime.format(session.createdAt))"
                )
                .accessibilityValue(session.running ? "运行中" : (session.id == currentSessionId ? "当前会话" : ""))
                .accessibilityHint("切换到该会话")
                .accessibilityAddTraits(session.id == currentSessionId ? .isSelected : [])
                .contextMenu {
                    if session.id == currentSessionId {
                        Button {
                            onCloneSession(session.id)
                        } label: {
                            Label("复制为新会话", systemImage: "doc.on.doc")
                        }
                        .accessibilityIdentifier("clone-current-session")
                    }
                    SessionRenameCommand(session: session) {
                        beginRename(session)
                    }
                    SessionDeleteCommand(session: session) {
                        deleteTarget = session
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
        .refreshable { await model.refresh() }
    }
}

private struct ChatSessionSidebarRow: View {
    let session: ChatSessionSummary
    let isCurrent: Bool

    private var isDirectModel: Bool {
        session.agent.isDirectModel
    }

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 5) {
                Text(session.name)
                    .limeFont(15, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink)
                    .lineLimit(2)
                    .multilineTextAlignment(.leading)

                HStack(spacing: 7) {
                    if isDirectModel {
                        AgentAvatarView(
                            agentId: session.agent.id,
                            icon: session.agent.icon,
                            size: 16
                        )
                        Text(session.agent.name)
                            .limeFont(12.5, weight: .medium)
                            .foregroundStyle(LimeTheme.ink2)
                        Text("·")
                            .limeFont(12.5)
                            .foregroundStyle(LimeTheme.ink3)
                    }

                    Text(RelativeTime.format(session.createdAt))
                        .limeFont(12.5)
                        .foregroundStyle(LimeTheme.ink2)

                    if session.running {
                        HStack(spacing: 5) {
                            PulsingDot()
                            Text("运行中")
                                .limeFont(11.5, weight: .semibold)
                                .foregroundStyle(LimeTheme.ok)
                        }
                    }
                }
            }

            Spacer(minLength: 8)

            if isCurrent {
                Image(systemName: "checkmark")
                    .limeFont(13, weight: .semibold)
                    .foregroundStyle(LimeTheme.accent)
                    .accessibilityHidden(true)
            }
        }
        .padding(.vertical, 2)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityValue(session.running ? "运行中" : (isCurrent ? "当前会话" : ""))
    }

    private var accessibilityLabel: String {
        var parts: [String] = []
        if isDirectModel {
            parts.append(session.agent.name)
        }
        parts.append(session.name)
        parts.append(RelativeTime.format(session.createdAt))
        return parts.joined(separator: "，")
    }
}
