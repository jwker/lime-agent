import SwiftUI

struct ChatView: View {
    static let userMessageMarkdownSurface: MarkdownSurface = .chatUser
    static let assistantMessageMarkdownSurface: MarkdownSurface = .chatAssistant

    @MainActor
    static func markdownOptions(imageLoader: RemoteImageLoader) -> MarkdownRenderOptions {
        var options = MarkdownRenderOptions()
        options.parseImages = true
        options.remoteImageLoader = imageLoader
        return options
    }

    let agentId: String
    let agentName: String
    let sessionId: String?
    let agentIcon: String?
    let remoteImageLoader: RemoteImageLoader
    let onSelectSession: (String?) -> Void
    let onOpenBranchSession: (String?, String?, ChatDraftFork?) -> Void
    let onOpenAgentDetail: () -> Void
    let onOpenFiles: () -> Void

    @State private var model: ChatModel
    @State private var sessionsModel: SessionListModel
    @State private var isSessionSidebarPresented = false
    @State private var hasScrolledToBottom = false
    @State private var isFollowingBottom = true
    @State private var isUserScrolling = false
    @State private var isProcessToggleLayoutChange = false
    @State private var processToggleGeneration = 0
    @State private var pendingAnchorId: String?
    @State private var groupExpansion = ProcessGroupExpansionState()
    @State private var composerDraft: String
    @State private var isBranchTreePresented = false
    @State private var branchTreeRefreshToken = 0
    @State private var branchConfirm: BranchConfirmAction?
    @State private var branchBusy = false
    @State private var branchErrorMessage: String?
    @State private var pendingCloneConfirm = false
    @State private var pendingCloneAfterSidebar = false
    @State private var rawAnswerIds: Set<String> = []
    @State private var copiedAnswerIds: Set<String> = []
    @State private var copyFeedbackTasks: [String: Task<Void, Never>] = [:]

    init(
        agentId: String,
        agentName: String,
        sessionId: String?,
        connection: ConnectionModel,
        sessionList: SessionListModel? = nil,
        isDirectModel: Bool = false,
        agentIcon: String? = nil,
        draftText: String? = nil,
        pendingFork: ChatDraftFork? = nil,
        onSelectSession: @escaping (String?) -> Void,
        onOpenBranchSession: @escaping (String?, String?, ChatDraftFork?) -> Void = { _, _, _ in },
        onOpenAgentDetail: @escaping () -> Void,
        onOpenFiles: @escaping () -> Void
    ) {
        self.agentId = agentId
        self.agentName = agentName
        self.sessionId = sessionId
        self.agentIcon = agentIcon
        self.remoteImageLoader = connection.remoteImageLoader
        self.onSelectSession = onSelectSession
        self.onOpenBranchSession = onOpenBranchSession
        self.onOpenAgentDetail = onOpenAgentDetail
        self.onOpenFiles = onOpenFiles
        _composerDraft = State(initialValue: draftText ?? "")
        _model = State(initialValue: ChatModel(
            connection: connection,
            agentId: agentId,
            sessionId: sessionId,
            isDirectModel: isDirectModel,
            sessionList: sessionList,
            pendingFork: pendingFork
        ))
        _sessionsModel = State(initialValue: SessionListModel(
            connection: connection,
            agentId: agentId,
            fallbackAgent: AgentTarget(
                id: agentId,
                name: agentName,
                icon: agentIcon,
                builtIn: isDirectModel ? true : nil,
                readOnly: isDirectModel ? true : nil,
                feature: isDirectModel ? BuiltInAgentFeature.directModel.rawValue : nil
            ),
            onSessionRenamed: { updated in
                sessionList?.applyRenamedSession(updated)
            },
            onSessionDeleted: { deleted in
                sessionList?.applyDeletedSession(deleted)
            }
        ))
    }

    var body: some View {
        content
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .background(LimeTheme.readingCard.ignoresSafeArea())
            .contentShape(Rectangle())
            .simultaneousGesture(
                TapGesture().onEnded {
                    LimeKeyboard.dismiss()
                }
            )
            .safeAreaInset(edge: .bottom, spacing: 0) {
                ChatComposerView(model: model, draft: $composerDraft)
            }
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    isSessionSidebarPresented = true
                } label: {
                    Image(systemName: "list.bullet")
                }
                .accessibilityLabel("会话列表")
            }
            if !model.isDirectModel, model.sessionId != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        isBranchTreePresented = true
                    } label: {
                        Image(systemName: "arrow.triangle.branch")
                    }
                    .accessibilityLabel("分支树")
                    .accessibilityIdentifier("open-branch-tree")
                }
            }
            if model.visibility.showsAgentDetail || model.visibility.showsFiles {
                ToolbarItem(placement: .topBarTrailing) {
                    Menu {
                        if !model.isDirectModel, model.sessionId != nil {
                            Button {
                                requestClone()
                            } label: {
                                Label("复制为新会话", systemImage: "doc.on.doc")
                            }
                            .accessibilityIdentifier("clone-chat-session")
                        }
                        if model.visibility.showsAgentDetail {
                            Button {
                                onOpenAgentDetail()
                            } label: {
                                Label("Agent 详情", systemImage: "info.circle")
                            }
                        }
                        if model.visibility.showsFiles {
                            Button {
                                onOpenFiles()
                            } label: {
                                Label("文件", systemImage: "folder")
                            }
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                    }
                    .accessibilityLabel("更多")
                }
            }
        }
        .sheet(isPresented: $isSessionSidebarPresented) {
            ChatSessionSidebarView(
                model: sessionsModel,
                currentSessionId: model.sessionId,
                onNewSession: { selectSession(nil) },
                onSelectSession: { selectSession($0) },
                onCloneSession: { _ in requestClone() },
                onSessionDeleted: { deleted in
                    if deleted.id == model.sessionId {
                        selectSession(nil)
                    }
                }
            )
        }
        .sheet(isPresented: $isBranchTreePresented) {
            ChatBranchTreeView(
                model: model,
                refreshToken: branchTreeRefreshToken,
                onNavigateCompleted: { editorText in
                    handleTreeNavigated(editorText)
                },
                onForked: { response in
                    handleTreeForked(response)
                }
            )
        }
        .confirmationDialog(
            branchConfirmTitle,
            isPresented: Binding(
                get: { branchConfirm != nil },
                set: { visible in
                    if !visible { branchConfirm = nil }
                }
            ),
            titleVisibility: .visible,
            presenting: branchConfirm
        ) { action in
            branchConfirmActions(action)
        } message: { action in
            Text(branchConfirmMessage(action))
        }
        .alert(
            "分支操作失败",
            isPresented: Binding(
                get: { branchErrorMessage != nil },
                set: { visible in
                    if !visible { branchErrorMessage = nil }
                }
            )
        ) {
            Button("好", role: .cancel) {}
        } message: {
            Text(branchErrorMessage ?? "")
        }
        .scrollDismissesKeyboard(.interactively)
        .background(InteractivePopGestureEnabler())
        .task {
            resetScrollTracking()
            model.load()
        }
        .onChange(of: model.sessionId) { _, _ in
            resetScrollTracking()
            groupExpansion.reset()
            resetAnswerActionState()
        }
        .onChange(of: isSessionSidebarPresented) { _, presented in
            if !presented, pendingCloneAfterSidebar {
                pendingCloneAfterSidebar = false
                Task {
                    try? await Task.sleep(for: .milliseconds(250))
                    await performClone()
                }
            }
            if !presented, pendingCloneConfirm {
                pendingCloneConfirm = false
                Task {
                    try? await Task.sleep(for: .milliseconds(350))
                    branchConfirm = .clone
                }
            }
        }
        .onChange(of: model.historyState) { _, state in
            if state == .loading {
                resetScrollTracking()
                groupExpansion.reset()
                resetAnswerActionState()
            }
        }
        .onDisappear { model.cancel() }
    }

    private func copyAssistantAnswer(_ item: DisplayItem) {
        guard case .assistantMessage(let message) = item else { return }
        UIPasteboard.general.string = message.text
        copiedAnswerIds.insert(message.id)
        copyFeedbackTasks[message.id]?.cancel()
        copyFeedbackTasks[message.id] = Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(1500))
            guard !Task.isCancelled else { return }
            copiedAnswerIds.remove(message.id)
            copyFeedbackTasks.removeValue(forKey: message.id)
        }
        LimeAccessibility.announce("已复制回答")
    }

    private func toggleAssistantAnswerRaw(_ item: DisplayItem) {
        guard case .assistantMessage(let message) = item else { return }
        if rawAnswerIds.contains(message.id) {
            rawAnswerIds.remove(message.id)
        } else {
            rawAnswerIds.insert(message.id)
        }
    }

    private func resetAnswerActionState() {
        rawAnswerIds.removeAll()
        copiedAnswerIds.removeAll()
        for task in copyFeedbackTasks.values {
            task.cancel()
        }
        copyFeedbackTasks.removeAll()
    }

    private func selectSession(_ targetSessionId: String?) {
        isSessionSidebarPresented = false
        guard targetSessionId != model.sessionId else { return }
        if targetSessionId == sessionId {
            model.switchSession(to: targetSessionId)
        } else {
            model.cancel()
            onSelectSession(targetSessionId)
        }
    }

    private func requestFork(_ entryId: String) {
        branchErrorMessage = nil
        if model.isRunning || model.isStopping {
            branchConfirm = .fork(entryId: entryId)
        } else {
            Task { await performFork(entryId: entryId) }
        }
    }

    private func requestClone() {
        guard !model.isDirectModel, model.sessionId != nil else { return }
        branchErrorMessage = nil
        let shouldConfirm = model.isRunning || model.isStopping
        if isSessionSidebarPresented {
            isSessionSidebarPresented = false
            if shouldConfirm {
                pendingCloneConfirm = true
            } else {
                pendingCloneAfterSidebar = true
            }
            return
        }
        if shouldConfirm {
            branchConfirm = .clone
        } else {
            Task { await performClone() }
        }
    }

    private func handleTreeNavigated(_ editorText: String?) {
        isBranchTreePresented = false
        model.load()
        if let editorText, !editorText.isEmpty {
            composerDraft = editorText
        }
    }

    private func handleTreeForked(_ response: ForkChatSessionResponse) {
        isBranchTreePresented = false
        handleForkResponse(response)
    }

    private func handleForkResponse(_ response: ForkChatSessionResponse) {
        model.cancel()
        if let session = response.session {
            onOpenBranchSession(
                session.id,
                response.editorText.isEmpty ? nil : response.editorText,
                nil
            )
        } else if let draft = response.draft {
            onOpenBranchSession(
                nil,
                response.editorText.isEmpty ? nil : response.editorText,
                ChatDraftFork(
                    sourceSessionId: draft.sourceSessionId,
                    sessionName: draft.sessionName
                )
            )
        }
    }

    @MainActor
    private func performFork(entryId: String) async {
        guard !branchBusy, model.sessionId != nil else { return }
        branchBusy = true
        defer { branchBusy = false }
        await model.stopForBranch()
        do {
            let response = try await model.forkChatSession(entryId: entryId)
            handleForkResponse(response)
        } catch {
            branchErrorMessage = error.displayMessage(fallback: "切出新会话失败。")
        }
    }

    @MainActor
    private func performClone() async {
        guard !branchBusy, model.sessionId != nil else { return }
        branchBusy = true
        defer { branchBusy = false }
        await model.stopForBranch()
        do {
            let response = try await model.cloneChatSession()
            model.cancel()
            onOpenBranchSession(response.session.id, nil, nil)
        } catch {
            branchErrorMessage = error.displayMessage(fallback: "复制为新会话失败。")
        }
    }

    private var branchConfirmTitle: String {
        switch branchConfirm {
        case .fork:
            return "切出新会话"
        case .clone:
            return "复制为新会话"
        case nil:
            return ""
        }
    }

    private func branchConfirmMessage(_ action: BranchConfirmAction) -> String {
        let base: String
        switch action {
        case .fork:
            base = "将保留这条用户消息之前的历史并创建独立新会话，消息文本会填入输入框；原会话保持不变。"
        case .clone:
            base = "将当前活动分支完整复制为一个独立新会话，原会话保持不变。"
        }
        if model.isRunning || model.isStopping {
            return "\(base)\n\n当前回复正在运行，继续将先停止当前回复。"
        }
        return base
    }

    @ViewBuilder
    private func branchConfirmActions(_ action: BranchConfirmAction) -> some View {
        switch action {
        case .fork(let entryId):
            Button("继续") {
                branchConfirm = nil
                Task { await performFork(entryId: entryId) }
            }
        case .clone:
            Button("继续") {
                branchConfirm = nil
                Task { await performClone() }
            }
        }
        Button("取消", role: .cancel) {
            branchConfirm = nil
        }
    }

    private func userMessageEntryId(for item: DisplayItem) -> String? {
        guard case .userMessage(let message) = item else { return nil }
        let suffix = ":user"
        guard message.id.hasSuffix(suffix) else { return nil }
        let entryId = String(message.id.dropLast(suffix.count))
        return entryId.isEmpty ? nil : entryId
    }

    private func resetScrollTracking() {
        hasScrolledToBottom = false
        isFollowingBottom = true
        isUserScrolling = false
        pendingAnchorId = nil
    }

    @ViewBuilder
    private var content: some View {
        switch model.historyState {
        case .loading:
            loadingView
        case .failed(let failure):
            failedView(failure)
        case .loaded:
            if model.items.isEmpty {
                emptyView
            } else {
                historyView
            }
        }
    }

    private var loadingView: some View {
        ProgressView("正在加载历史…")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载历史", systemImage: "exclamationmark.triangle")
        } description: {
            Text(
                [failure.message, failure.hint]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty }
                    .joined(separator: "\n")
            )
        } actions: {
            Button("重试") {
                model.load()
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .accessibilityLabel("重试加载历史")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var emptyView: some View {
        ContentUnavailableView {
            Label(
                model.sessionId == nil ? "还没有消息" : "这个会话还没有消息",
                systemImage: "bubble.left.and.bubble.right"
            )
        } description: {
            Text(model.sessionId == nil ? "输入第一条消息开始会话" : "输入消息开始这段会话")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var displayRows: [ChatDisplayRow] {
        ProcessGroupDerivation.deriveRows(from: model.items, running: model.isRunning)
    }

    @ViewBuilder
    private func rowView(_ row: ChatDisplayRow) -> some View {
        switch row {
        case .item(let item):
            let forkEntryId = model.isDirectModel ? nil : userMessageEntryId(for: item)
            let streamingAssistantId = ProcessGroupDerivation.streamingAssistantMessageId(
                in: model.items,
                running: model.isRunning
            )
            ChatItemRow(
                item: item,
                canRetry: model.canRetry(errorId: item.id),
                remoteImageLoader: remoteImageLoader,
                canFork: forkEntryId != nil,
                isStreamingAssistant: item.id == streamingAssistantId,
                isAnswerRaw: rawAnswerIds.contains(item.id),
                isAnswerCopied: copiedAnswerIds.contains(item.id),
                onRetry: { model.retry(errorId: item.id) },
                onFork: {
                    if let forkEntryId {
                        requestFork(forkEntryId)
                    }
                },
                onCopyAnswer: { copyAssistantAnswer(item) },
                onToggleAnswerRaw: { toggleAssistantAnswerRaw(item) }
            )
        case .processGroup(let group):
            ChatProcessGroupRow(
                group: group,
                expanded: groupExpansion.isExpanded(group),
                onToggleGroup: {
                    suspendAutoFollowForProcessToggle()
                    withAnimation(.easeInOut(duration: 0.18)) {
                        groupExpansion.toggle(group)
                    }
                },
                onToggleDetail: { suspendAutoFollowForProcessToggle() }
            )
            .padding(.bottom, 10)
        }
    }

    private var historyView: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 0) {
                    earlierSection
                    ForEach(displayRows) { row in
                        rowView(row)
                            .id(ScrollTarget.row(row.id))
                    }
                    Color.clear
                        .frame(height: 1)
                        .id(ScrollTarget.bottom)
                }
                .padding(.top, 8)
                .padding(.bottom, 24)
                .limeReadableWidth(LimeLayout.chatMaxWidth)
                .padding(.horizontal, 24)
            }
            .scrollDismissesKeyboard(.interactively)
            .onScrollGeometryChange(for: ChatScrollMetrics.self) { geometry in
                ChatScrollMetrics(
                    offsetY: geometry.contentOffset.y,
                    distanceToBottom: geometry.contentSize.height
                        - geometry.contentOffset.y
                        - geometry.containerSize.height
                        + geometry.contentInsets.bottom
                )
            } action: { oldMetrics, newMetrics in
                if ChatAutoFollowPolicy.shouldPauseForUserScroll(
                    previousOffsetY: oldMetrics.offsetY,
                    currentOffsetY: newMetrics.offsetY,
                    isUserScrolling: isUserScrolling
                ) {
                    isFollowingBottom = false
                } else if ChatAutoFollowPolicy.shouldResumeForUserScroll(
                    previousOffsetY: oldMetrics.offsetY,
                    currentOffsetY: newMetrics.offsetY,
                    isUserScrolling: isUserScrolling,
                    distanceToBottom: newMetrics.distanceToBottom
                ) {
                    isFollowingBottom = true
                }
            }
            .onScrollGeometryChange(for: CGSize.self) { geometry in
                CGSize(
                    width: geometry.contentSize.height,
                    height: geometry.containerSize.height
                )
            } action: { _, _ in
                guard isFollowingBottom, !isUserScrolling, !isProcessToggleLayoutChange else { return }
                scrollToBottom(proxy)
            }
            .onScrollPhaseChange { _, phase in
                isUserScrolling = phase == .tracking
                    || phase == .interacting
                    || phase == .decelerating
            }
            .onAppear {
                guard !hasScrolledToBottom, !model.items.isEmpty else { return }
                scrollToBottom(proxy)
            }
            .onChange(of: model.items) { oldItems, newItems in
                groupExpansion.prune(keeping: Set(newItems.map(\.id)))
                handleItemsChange(oldItems: oldItems, newItems: newItems, proxy: proxy)
            }
        }
    }

    @ViewBuilder
    private var earlierSection: some View {
        switch model.earlierState {
        case .loading:
            ProgressView("正在加载更早历史…")
                .controlSize(.small)
                .frame(maxWidth: .infinity)
                .padding(.vertical, 6)
                .padding(.bottom, 6)
                .accessibilityLabel("正在加载更早历史")
        case .failed(let failure):
            VStack(alignment: .leading, spacing: 10) {
                Label {
                    Text(failure.message)
                        .fixedSize(horizontal: false, vertical: true)
                } icon: {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(LimeTheme.danger)
                }
                .font(.subheadline)

                if let hint = failure.hint, !hint.isEmpty {
                    Text(hint)
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Button {
                    loadEarlier()
                } label: {
                    Text("重试")
                        .font(.subheadline.weight(.semibold))
                        .multilineTextAlignment(.center)
                        .padding(.vertical, 6)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 34)
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .accessibilityLabel("重试加载更早历史")
            }
            .padding(.bottom, 8)
            .accessibilityElement(children: .combine)
        case .idle:
            if model.nextCursor != nil {
                Button {
                    loadEarlier()
                } label: {
                    Text("加载更早")
                        .limeFont(13, weight: .semibold)
                        .multilineTextAlignment(.center)
                        .padding(.vertical, 6)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 36)
                }
                .buttonStyle(.glass)
                .tint(LimeTheme.ink)
                .accessibilityLabel("加载更早历史")
                .padding(.bottom, 8)
            }
        }
    }

    private func loadEarlier() {
        pendingAnchorId = model.items.first?.id
        model.loadEarlier()
    }

    private func scrollToBottom(_ proxy: ScrollViewProxy) {
        Task { @MainActor in
            await Task.yield()
            guard isFollowingBottom, !isUserScrolling else { return }
            hasScrolledToBottom = true
            proxy.scrollTo(ScrollTarget.bottom, anchor: .bottom)
        }
    }

    private func suspendAutoFollowForProcessToggle() {
        processToggleGeneration += 1
        let generation = processToggleGeneration
        isProcessToggleLayoutChange = true
        Task { @MainActor in
            try? await Task.sleep(for: .milliseconds(350))
            guard generation == processToggleGeneration else { return }
            isProcessToggleLayoutChange = false
        }
    }

    private func handleItemsChange(
        oldItems: [DisplayItem],
        newItems: [DisplayItem],
        proxy: ScrollViewProxy
    ) {
        if let anchorId = pendingAnchorId, newItems.contains(where: { $0.id == anchorId }) {
            pendingAnchorId = nil
            let rows = ProcessGroupDerivation.deriveRows(from: newItems, running: model.isRunning)
            let anchor = ProcessGroupDerivation.anchorTarget(
                containing: anchorId,
                in: rows,
                expansionState: groupExpansion
            )
            Task { @MainActor in
                await Task.yield()
                switch anchor {
                case .row(let id):
                    proxy.scrollTo(ScrollTarget.row(id), anchor: .top)
                case .processItem(let id):
                    proxy.scrollTo(ScrollTarget.processItem(id), anchor: .top)
                case nil:
                    break
                }
            }
            return
        }
        let oldIds = Set(oldItems.map(\.id))
        let addedUserMessage = newItems.contains { item in
            guard !oldIds.contains(item.id) else { return false }
            if case .userMessage = item { return true }
            return false
        }
        if addedUserMessage {
            isFollowingBottom = true
        }
        guard ChatAutoFollowPolicy.shouldFollow(
            hasScrolledToBottom: hasScrolledToBottom,
            isNearBottom: isFollowingBottom,
            hasPendingAnchor: pendingAnchorId != nil,
            hasNewItems: !newItems.isEmpty
        ) else { return }
        scrollToBottom(proxy)
    }
}

enum ChatAutoFollowPolicy {
    static let resumeThreshold: CGFloat = 32

    static func shouldFollow(
        hasScrolledToBottom: Bool,
        isNearBottom: Bool,
        hasPendingAnchor: Bool,
        hasNewItems: Bool
    ) -> Bool {
        guard !hasPendingAnchor, hasNewItems else { return false }
        return !hasScrolledToBottom || isNearBottom
    }

    static func shouldPauseForUserScroll(
        previousOffsetY: CGFloat,
        currentOffsetY: CGFloat,
        isUserScrolling: Bool
    ) -> Bool {
        isUserScrolling && currentOffsetY < previousOffsetY
    }

    static func shouldResumeForUserScroll(
        previousOffsetY: CGFloat,
        currentOffsetY: CGFloat,
        isUserScrolling: Bool,
        distanceToBottom: CGFloat
    ) -> Bool {
        isUserScrolling
            && currentOffsetY > previousOffsetY
            && distanceToBottom <= resumeThreshold
    }
}

private struct ChatScrollMetrics: Equatable {
    let offsetY: CGFloat
    let distanceToBottom: CGFloat
}

private enum ScrollTarget: Hashable {
    case row(String)
    case processItem(String)
    case bottom
}

private enum BranchConfirmAction: Identifiable, Equatable {
    case fork(entryId: String)
    case clone

    var id: String {
        switch self {
        case .fork(let entryId):
            return "fork:\(entryId)"
        case .clone:
            return "clone"
        }
    }
}

private struct ChatItemRow: View {
    let item: DisplayItem
    let canRetry: Bool
    let remoteImageLoader: RemoteImageLoader
    let canFork: Bool
    let isStreamingAssistant: Bool
    let isAnswerRaw: Bool
    let isAnswerCopied: Bool
    let onRetry: () -> Void
    let onFork: () -> Void
    let onCopyAnswer: () -> Void
    let onToggleAnswerRaw: () -> Void

    private var markdownOptions: MarkdownRenderOptions {
        ChatView.markdownOptions(imageLoader: remoteImageLoader)
    }

    var body: some View {
        Group {
            switch item {
            case .userMessage(let message):
                HStack(alignment: .top, spacing: 0) {
                    Spacer(minLength: 44)
                    HuggingWidthLayout {
                        MarkdownView(
                            text: message.text,
                            surface: ChatView.userMessageMarkdownSurface,
                            options: markdownOptions
                        )
                    }
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(
                        UnevenRoundedRectangle(
                            topLeadingRadius: 22,
                            bottomLeadingRadius: 22,
                            bottomTrailingRadius: 7,
                            topTrailingRadius: 22,
                            style: .continuous
                        )
                        .fill(LimeTheme.accent)
                    )
                }
                .accessibilityElement(children: .contain)
                .accessibilityLabel("用户消息：\(message.text)")
                .contextMenu {
                    if canFork {
                        Button {
                            onFork()
                        } label: {
                            Label("切出新会话", systemImage: "arrow.triangle.branch")
                        }
                        .accessibilityIdentifier("fork-user-message")
                    }
                }
            case .assistantMessage(let message):
                VStack(alignment: .leading, spacing: 8) {
                    if isAnswerRaw {
                        Text(message.text)
                            .limeFont(13.5, design: .monospaced)
                            .foregroundStyle(LimeTheme.ink2)
                            .lineSpacing(3)
                            .textSelection(.enabled)
                            .fixedSize(horizontal: false, vertical: true)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    } else {
                        MarkdownView(
                            text: message.text,
                            surface: ChatView.assistantMessageMarkdownSurface,
                            options: markdownOptions
                        )
                        .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    if showsAnswerActions(message) {
                        AssistantAnswerActionsRow(
                            messageId: message.id,
                            isCopied: isAnswerCopied,
                            isRaw: isAnswerRaw,
                            onCopy: onCopyAnswer,
                            onToggleRaw: onToggleAnswerRaw
                        )
                    }
                }
            case .thinking, .toolCall:
                EmptyView()
            case .error(let errorItem):
                ChatErrorCard(item: errorItem, canRetry: canRetry, onRetry: onRetry)
            }
        }
        .padding(.bottom, bottomGap)
    }

    private var bottomGap: CGFloat {
        switch item {
        case .thinking, .toolCall:
            return 4
        case .userMessage, .assistantMessage, .error:
            return 13
        }
    }

    private func showsAnswerActions(_ message: ChatAssistantMessage) -> Bool {
        !message.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
            && !isStreamingAssistant
    }
}

private struct AssistantAnswerActionsRow: View {
    let messageId: String
    let isCopied: Bool
    let isRaw: Bool
    let onCopy: () -> Void
    let onToggleRaw: () -> Void

    var body: some View {
        HStack(spacing: 4) {
            Button(action: onCopy) {
                Image(systemName: isCopied ? "checkmark" : "doc.on.doc")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(isCopied ? LimeTheme.ok : LimeTheme.ink3)
                    .frame(width: 28, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(isCopied ? "已复制回答" : "复制回答")
            .accessibilityIdentifier("copy-assistant-answer-\(messageId)")

            Button(action: onToggleRaw) {
                Image(systemName: isRaw ? "eye" : "chevron.left.forwardslash.chevron.right")
                    .font(.system(size: 12.5, weight: .medium))
                    .foregroundStyle(isRaw ? LimeTheme.accent : LimeTheme.ink3)
                    .frame(width: 28, height: 28)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(isRaw ? "显示渲染内容" : "显示 Markdown 原文")
            .accessibilityValue(isRaw ? "原文视图已显示" : "")
            .accessibilityIdentifier("toggle-assistant-answer-raw-\(messageId)")
        }
        .padding(.leading, -6)
        .accessibilityElement(children: .contain)
    }
}

private struct HuggingWidthLayout: Layout {
    func sizeThatFits(
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) -> CGSize {
        guard let subview = subviews.first else { return .zero }
        let ideal = subview.sizeThatFits(.unspecified)
        let width: CGFloat
        if let proposedWidth = proposal.width {
            width = min(ideal.width, proposedWidth)
        } else {
            width = ideal.width
        }
        return subview.sizeThatFits(ProposedViewSize(width: width, height: proposal.height))
    }

    func placeSubviews(
        in bounds: CGRect,
        proposal: ProposedViewSize,
        subviews: Subviews,
        cache: inout ()
    ) {
        guard let subview = subviews.first else { return }
        subview.place(
            at: bounds.origin,
            proposal: ProposedViewSize(width: bounds.width, height: bounds.height)
        )
    }
}

private struct ChatProcessGroupRow: View {
    let group: ProcessGroup
    let expanded: Bool
    let onToggleGroup: () -> Void
    let onToggleDetail: () -> Void
    @State private var expandedItemIds: Set<String> = []
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var summary: ProcessGroupSummary {
        ProcessGroupSummary(group: group, expanded: expanded)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                onToggleGroup()
            } label: {
                summaryLabel
            }
            .buttonStyle(.plain)
            .accessibilityLabel(summary.accessibilityLabel)
            .accessibilityHint(summary.accessibilityHint)
            .accessibilityValue(expanded ? "已展开" : "已折叠")
            .accessibilityIdentifier("process-group-summary-\(group.itemIds.first ?? "")")

            if expanded {
                Rectangle()
                    .fill(LimeTheme.line)
                    .frame(height: 1)

                VStack(alignment: .leading, spacing: 2) {
                    ForEach(group.items) { item in
                        if let presentation = item.processPresentation {
                            ChatProcessItemRow(
                                item: item,
                                presentation: presentation,
                                isExpanded: expandedItemIds.contains(item.id),
                                onToggle: {
                                    onToggleDetail()
                                    withAnimation(.easeInOut(duration: 0.18)) {
                                        if expandedItemIds.contains(item.id) {
                                            expandedItemIds.remove(item.id)
                                        } else {
                                            expandedItemIds.insert(item.id)
                                        }
                                    }
                                }
                            )
                            .id(ScrollTarget.processItem(item.id))
                        }
                    }
                }
                .padding(.top, 4)
                .padding(.bottom, 6)
            }
        }
    }

    private var summaryLabel: some View {
        HStack(spacing: 7) {
            Image(systemName: "chevron.right")
                .limeFont(11, weight: .semibold)
                .foregroundStyle(LimeTheme.ink3)
                .rotationEffect(.degrees(expanded ? 90 : 0))
                .accessibilityHidden(true)

            Text(summary.label)
                .limeFont(12, weight: .semibold)
                .foregroundStyle(LimeTheme.ink)
                .fixedSize(horizontal: true, vertical: false)

            if let stats = summary.statsText {
                Text("·")
                    .limeFont(11)
                    .foregroundStyle(LimeTheme.ink3)
                    .accessibilityHidden(true)

                Text(stats)
                    .limeFont(11)
                    .foregroundStyle(LimeTheme.ink3)
                    .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                    .truncationMode(.tail)
            }

            if let failure = summary.failureText {
                HStack(spacing: 3) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .limeFont(10)
                        .accessibilityHidden(true)
                    Text(failure)
                        .limeFont(11, weight: .semibold)
                }
                .foregroundStyle(LimeTheme.danger)
                .layoutPriority(2)
                .fixedSize(
                    horizontal: !dynamicTypeSize.isAccessibilitySize,
                    vertical: true
                )
            }

            if let active = summary.activeText {
                HStack(spacing: 4) {
                    ProgressView()
                        .controlSize(.mini)
                        .tint(LimeTheme.ink3)
                        .accessibilityHidden(true)
                    Text(active)
                        .limeFont(11)
                        .foregroundStyle(LimeTheme.ink2)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                        .truncationMode(.tail)
                }
                .layoutPriority(1)
            }

            Spacer(minLength: 0)
        }
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity, minHeight: 44, alignment: .leading)
        .contentShape(Rectangle())
    }
}

private struct ChatProcessItemRow: View {
    let item: DisplayItem
    let presentation: ProcessItemPresentation
    let isExpanded: Bool
    let onToggle: () -> Void
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button(action: onToggle) {
                header
            }
            .buttonStyle(.plain)
            .accessibilityLabel(item.processAccessibilityLabel ?? presentation.title)
            .accessibilityHint(item.processAccessibilityHint(expanded: isExpanded))
            .accessibilityValue(isExpanded ? "已展开" : "已折叠")
            .accessibilityIdentifier("process-item-\(item.id)")

            if isExpanded {
                detailView
                    .padding(.top, 6)
                    .padding(.horizontal, 6)
                    .padding(.bottom, 6)
            }
        }
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: dynamicTypeSize.isAccessibilitySize ? .top : .center, spacing: 7) {
                Image(systemName: iconName)
                    .limeFont(12, weight: .medium)
                    .foregroundStyle(LimeTheme.ink3)
                    .frame(width: 18, height: 18)
                    .accessibilityHidden(true)

                Text(presentation.title)
                    .limeFont(13, weight: .medium)
                    .foregroundStyle(LimeTheme.ink2)
                    .lineLimit(1)
                    .fixedSize(horizontal: false, vertical: true)
                    .layoutPriority(1)

                if !dynamicTypeSize.isAccessibilitySize, !presentation.summary.isEmpty {
                    Text(presentation.summary)
                        .limeFont(11.5, design: summaryDesign)
                        .foregroundStyle(LimeTheme.ink3)
                        .lineLimit(1)
                        .truncationMode(.tail)
                }

                Spacer(minLength: 6)

                if !dynamicTypeSize.isAccessibilitySize,
                   let status = presentation.toolStatus,
                   let statusText = presentation.statusText {
                    statusView(status, text: statusText)
                        .layoutPriority(2)
                }

                Image(systemName: "chevron.down")
                    .limeFont(10, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink3)
                    .rotationEffect(.degrees(isExpanded ? 180 : 0))
                    .accessibilityHidden(true)
            }

            if dynamicTypeSize.isAccessibilitySize, !presentation.summary.isEmpty {
                Text(presentation.summary)
                    .limeFont(11.5, design: summaryDesign)
                    .foregroundStyle(LimeTheme.ink3)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.leading, 25)
            }

            if dynamicTypeSize.isAccessibilitySize,
               let status = presentation.toolStatus,
               let statusText = presentation.statusText {
                statusView(status, text: statusText)
                    .padding(.leading, 25)
            }
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
    }

    private var iconName: String {
        switch presentation.icon {
        case .thinking:
            return "sparkle"
        case .file:
            return "doc.text"
        case .terminal:
            return "terminal"
        }
    }

    private var summaryDesign: Font.Design {
        if case .toolCall = item {
            return .monospaced
        }
        return .default
    }

    private func statusView(_ status: ChatToolCall.Status, text: String) -> some View {
        HStack(spacing: 4) {
            switch status {
            case .running:
                ProgressView()
                    .controlSize(.mini)
                    .tint(LimeTheme.ink3)
                    .accessibilityHidden(true)
            case .completed:
                Image(systemName: "checkmark.circle.fill")
                    .limeFont(11)
                    .foregroundStyle(LimeTheme.ok.opacity(0.85))
                    .accessibilityHidden(true)
            case .failed:
                Image(systemName: "exclamationmark.triangle.fill")
                    .limeFont(11)
                    .foregroundStyle(LimeTheme.danger)
                    .accessibilityHidden(true)
            }
            Text(text)
                .limeFont(11, weight: .semibold)
                .foregroundStyle(status == .failed ? LimeTheme.danger : LimeTheme.ink3)
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                .fixedSize(horizontal: false, vertical: dynamicTypeSize.isAccessibilitySize)
        }
    }

    @ViewBuilder
    private var detailView: some View {
        if let detail = item.processDetail {
            switch detail {
            case .thinking(let text):
                ProcessDetailText(
                    text: text,
                    fontSize: 13,
                    design: .default,
                    color: LimeTheme.ink3,
                    lineSpacing: 4,
                    isScrollable: false
                )
            case .tool(let input, let output, let outputIsError):
                VStack(alignment: .leading, spacing: 8) {
                    if let input {
                        detailBlock(title: "输入", text: input)
                    }
                    if let output {
                        detailBlock(
                            title: outputIsError ? "错误" : "输出",
                            text: output,
                            isError: outputIsError,
                            isScrollable: true
                        )
                    }
                }
            }
        }
    }

    private func detailBlock(
        title: String,
        text: String,
        isError: Bool = false,
        isScrollable: Bool = false
    ) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .limeFont(11, weight: .semibold)
                .foregroundStyle(LimeTheme.ink3)
            ProcessDetailText(
                text: text,
                fontSize: 12,
                design: .monospaced,
                color: isError ? LimeTheme.danger : LimeTheme.ink2,
                lineSpacing: 3,
                isScrollable: isScrollable
            )
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(LimeTheme.chipBackground)
        )
    }
}

private struct ProcessDetailText: View {
    let text: String
    let fontSize: CGFloat
    let design: Font.Design
    let color: Color
    let lineSpacing: CGFloat
    let isScrollable: Bool

    @ScaledMetric(relativeTo: .body) private var scaledMaxHeight: CGFloat = 220
    @State private var contentHeight: CGFloat = 0

    @ViewBuilder
    var body: some View {
        if isScrollable {
            ScrollView(.vertical) {
                textView
                    .onGeometryChange(for: CGFloat.self) { proxy in
                        proxy.size.height
                    } action: { _, newHeight in
                        contentHeight = newHeight
                    }
            }
            .frame(
                height: min(max(contentHeight, 1), scaledMaxHeight),
                alignment: .topLeading
            )
            .scrollDisabled(contentHeight <= scaledMaxHeight)
            .scrollIndicators(contentHeight > scaledMaxHeight ? .automatic : .hidden)
        } else {
            textView
        }
    }

    private var textView: some View {
        Text(text)
            .limeFont(fontSize, design: design)
            .foregroundStyle(color)
            .lineSpacing(lineSpacing)
            .frame(maxWidth: .infinity, alignment: .leading)
            .textSelection(.enabled)
            .fixedSize(horizontal: false, vertical: true)
    }
}

private struct ChatErrorCard: View {
    let item: ChatErrorItem
    let canRetry: Bool
    let onRetry: () -> Void

    var body: some View {
        GroupBox {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top, spacing: 10) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .limeFont(14)
                        .foregroundStyle(LimeTheme.danger)
                        .padding(.top, 1)
                        .accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 3) {
                        Text(item.displayTitle)
                            .limeFont(13, weight: .semibold)
                            .foregroundStyle(LimeTheme.ink)
                        Text(item.message)
                            .limeFont(13)
                            .foregroundStyle(LimeTheme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                        if let code = item.code, !code.isEmpty {
                            Text(code)
                                .limeFont(11.5, design: .monospaced)
                                .foregroundStyle(LimeTheme.ink3)
                        }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .accessibilityElement(children: .combine)

                if canRetry {
                    Button {
                        onRetry()
                    } label: {
                        Text("重试")
                            .limeFont(13, weight: .semibold)
                            .foregroundStyle(LimeTheme.accentForeground)
                            .multilineTextAlignment(.center)
                            .padding(.vertical, 6)
                            .frame(maxWidth: .infinity)
                            .frame(minHeight: 34)
                    }
                    .buttonStyle(.glassProminent)
                    .tint(LimeTheme.accent)
                    .accessibilityLabel("重试本回合")
                    .accessibilityIdentifier("chat-retry-error-\(item.id)")
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }
}
