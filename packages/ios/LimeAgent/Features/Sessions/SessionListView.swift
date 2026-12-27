import SwiftUI

struct SessionListView: View {
    let model: SessionListModel
    let home: HomeModel

    @State private var renameTarget: ChatSessionSummary?
    @State private var renameDraft = ""
    @State private var deleteTarget: ChatSessionSummary?

    var body: some View {
        content
            .task { await model.loadIfNeeded() }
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
        home.launch {
            // 等待系统确认弹窗完成收起后再展示错误弹窗，避免被正在关闭的弹窗吞掉。
            try? await Task.sleep(for: .milliseconds(300))
            _ = await model.deleteSession(session)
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
            Text(failure.displayText)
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
                        .contextMenu {
                            SessionRenameCommand(session: session) {
                                beginRename(session)
                            }
                            SessionDeleteCommand(session: session) {
                                deleteTarget = session
                            }
                        }
                        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
                            if !session.running, !session.id.isEmpty {
                                Button {
                                    deleteTarget = session
                                } label: {
                                    Image(systemName: "trash")
                                }
                                .tint(LimeTheme.danger)
                                .accessibilityLabel("删除会话")
                            }
                            SessionRenameCommand(session: session) {
                                beginRename(session)
                            }
                            .tint(LimeTheme.accent)
                        }
                        .listRowSeparator(.hidden)
                    }
                } header: {
                    if let title = group.title {
                        Text(title)
                    }
                }
            }
        }
        .listStyle(.insetGrouped)
        .environment(\.defaultMinListRowHeight, 36)
        .scrollContentBackground(.hidden)
        .contentMargins(.top, 0, for: .scrollContent)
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
            .padding(.vertical, 1)
            .frame(maxWidth: .infinity, minHeight: 36, alignment: .leading)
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
            HStack(spacing: 5) {
                AgentAvatarView(
                    agentId: session.agent.id,
                    icon: session.agent.icon,
                    size: 16
                )
                Text("\(session.agent.name) · \(RelativeTime.format(session.createdAt))")
                    .limeFont(12.5)
                    .foregroundStyle(LimeTheme.ink2)
                    .lineLimit(expanded ? nil : 1)
                    .fixedSize(horizontal: false, vertical: expanded)
            }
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



struct SessionRenameCommand: View {
    let session: ChatSessionSummary
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "pencil")
        }
        .accessibilityLabel("重命名会话：\(session.name)")
        .accessibilityHint("打开重命名弹窗")
    }
}

struct SessionDeleteCommand: View {
    let session: ChatSessionSummary
    let action: () -> Void

    var body: some View {
        Button(role: .destructive, action: action) {
            Image(systemName: "trash")
        }
        .disabled(session.running || session.id.isEmpty)
        .accessibilityLabel(
            session.running
                ? "删除会话不可用：运行中不可删除"
                : "删除会话：\(session.name)"
        )
        .accessibilityHint(session.running ? "运行中不可删除" : "打开删除确认弹窗")
    }
}

struct SessionRenamePromptModifier: ViewModifier {
    let model: SessionListModel
    @Binding var target: ChatSessionSummary?
    @Binding var draft: String
    @State private var alert: PresentedAlert?

    private enum PresentedAlert: Identifiable {
        case edit(ChatSessionSummary)
        case failure(LoadFailure)

        var id: String {
            switch self {
            case .edit(let session):
                return "edit-\(session.agent.id):\(session.id)"
            case .failure(let failure):
                return "failure-\(failure.message):\(failure.hint ?? "")"
            }
        }

        var title: String {
            switch self {
            case .edit:
                return "重命名会话"
            case .failure:
                return "重命名失败"
            }
        }
    }

    private var isPresented: Binding<Bool> {
        Binding(
            get: { alert != nil },
            set: { newValue in
                if !newValue {
                    dismissAlert()
                }
            }
        )
    }

    func body(content: Content) -> some View {
        content
            .onAppear {
                if let target, alert == nil {
                    alert = .edit(target)
                }
            }
            .onChange(of: target) { _, newValue in
                if let newValue {
                    alert = .edit(newValue)
                } else if case .edit = alert {
                    alert = nil
                }
            }
            .alert(
                alert?.title ?? "",
                isPresented: isPresented,
                presenting: alert
            ) { presented in
                switch presented {
                case .edit(let session):
                    TextField("会话名称", text: $draft)
                        .accessibilityLabel("会话名称")
                        .accessibilityHint("输入新的会话名称，最多 80 个字符")
                    Button("保存") {
                        submit(session: session, name: draft)
                    }
                    .accessibilityLabel("保存会话名称")
                    .accessibilityHint("保存并关闭重命名弹窗")
                    if session.nameSource == .custom {
                        Button("恢复默认名称", role: .destructive) {
                            submit(session: session, name: nil)
                        }
                        .accessibilityLabel("恢复默认会话名称")
                        .accessibilityHint("清除自定义名称并使用默认会话名称")
                    }
                    Button("取消", role: .cancel) {
                        dismissAlert()
                    }
                    .accessibilityLabel("取消重命名")
                    .accessibilityHint("关闭弹窗且不修改名称")
                case .failure:
                    Button("好", role: .cancel) {
                        dismissAlert()
                    }
                    .accessibilityLabel("关闭重命名错误提示")
                    .accessibilityHint("关闭错误提示")
                }
            } message: { presented in
                switch presented {
                case .edit(let session):
                    Text(
                        session.nameSource == .custom
                            ? "输入新的会话名称，最多 \(SessionListModel.sessionNameMaxLength) 个字符；也可以恢复默认名称。"
                            : "输入新的会话名称，最多 \(SessionListModel.sessionNameMaxLength) 个字符。"
                    )
                case .failure(let failure):
                    Text(failure.displayText)
                }
            }
    }

    private func dismissAlert() {
        if case .edit = alert {
            target = nil
        }
        alert = nil
        model.clearRenameError()
    }

    private func submit(session: ChatSessionSummary, name: String?) {
        target = nil
        alert = nil
        Task { @MainActor in
            let succeeded = await model.renameSession(session, to: name)
            guard !succeeded, let failure = model.renameError else { return }
            // 等待系统重命名弹窗完成收起后再展示错误弹窗，避免被正在关闭的弹窗吞掉。
            try? await Task.sleep(for: .milliseconds(300))
            alert = .failure(failure)
        }
    }
}

extension View {
    func sessionRenamePrompt(
        model: SessionListModel,
        target: Binding<ChatSessionSummary?>,
        draft: Binding<String>
    ) -> some View {
        modifier(SessionRenamePromptModifier(
            model: model,
            target: target,
            draft: draft
        ))
    }
}
