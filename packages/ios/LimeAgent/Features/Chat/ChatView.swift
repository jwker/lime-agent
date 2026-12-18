import SwiftUI

struct ChatView: View {
    let agentId: String
    let agentName: String
    let sessionId: String?
    let onSelectSession: (String?) -> Void
    let onOpenAgentDetail: () -> Void
    let onOpenFiles: () -> Void

    @State private var model: ChatModel
    @State private var sessionsModel: SessionListModel
    @State private var isSessionSidebarPresented = false
    @State private var hasScrolledToBottom = false
    @State private var isNearBottom = true
    @State private var pendingAnchorId: String?

    init(
        agentId: String,
        agentName: String,
        sessionId: String?,
        connection: ConnectionModel,
        sessionList: SessionListModel? = nil,
        onSelectSession: @escaping (String?) -> Void,
        onOpenAgentDetail: @escaping () -> Void,
        onOpenFiles: @escaping () -> Void
    ) {
        self.agentId = agentId
        self.agentName = agentName
        self.sessionId = sessionId
        self.onSelectSession = onSelectSession
        self.onOpenAgentDetail = onOpenAgentDetail
        self.onOpenFiles = onOpenFiles
        _model = State(initialValue: ChatModel(
            connection: connection,
            agentId: agentId,
            sessionId: sessionId,
            sessionList: sessionList
        ))
        _sessionsModel = State(initialValue: SessionListModel(
            connection: connection,
            agentId: agentId
        ))
    }

    var body: some View {
        ZStack {
            LimeAmbientBackground()
            content
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            ChatComposerView(model: model)
        }
        .navigationTitle(agentName)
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
            ToolbarItem(placement: .topBarTrailing) {
                Menu {
                    Button {
                        onOpenAgentDetail()
                    } label: {
                        Label("Agent 详情", systemImage: "info.circle")
                    }
                    Button {
                        onOpenFiles()
                    } label: {
                        Label("文件", systemImage: "folder")
                    }
                } label: {
                    Image(systemName: "ellipsis")
                }
                .accessibilityLabel("更多")
            }
        }
        .sheet(isPresented: $isSessionSidebarPresented) {
            ChatSessionSidebarView(
                model: sessionsModel,
                currentSessionId: model.sessionId,
                onNewSession: { selectSession(nil) },
                onSelectSession: { selectSession($0) }
            )
        }
        .scrollDismissesKeyboard(.interactively)
        .task {
            resetScrollTracking()
            model.load()
        }
        .onChange(of: model.sessionId) { _, _ in
            resetScrollTracking()
        }
        .onChange(of: model.historyState) { _, state in
            if state == .loading {
                resetScrollTracking()
            }
        }
        .onDisappear { model.cancel() }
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

    private func resetScrollTracking() {
        hasScrolledToBottom = false
        isNearBottom = true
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
        VStack(spacing: 10) {
            ProgressView()
            Text("正在加载历史…")
                .limeFont(13)
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("正在加载历史")
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                FailureMessageView(failure: failure)

                Button {
                    model.load()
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
                .accessibilityLabel("重试加载历史")
            }
            .padding(16)
            .limeGlassCard(cornerRadius: 22)
            .limeReadableWidth(LimeLayout.formMaxWidth)
            .padding(.horizontal, 16)
            .padding(.top, 12)
        }
    }

    private var emptyView: some View {
        VStack(spacing: 12) {
            Image(systemName: "bubble.left.and.bubble.right")
                .limeFont(24, weight: .medium)
                .foregroundStyle(LimeTheme.ink2)
                .frame(width: 54, height: 54)
                .background(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .fill(LimeTheme.fieldBackground)
                )
                .accessibilityHidden(true)
            Text(emptyMessage)
                .limeFont(14)
                .foregroundStyle(LimeTheme.ink2)
                .multilineTextAlignment(.center)
        }
        .limeReadableWidth(480)
        .padding(.horizontal, 32)
    }

    private var emptyMessage: String {
        model.sessionId == nil ? "还没有消息，输入第一条消息开始会话" : "这个会话还没有消息"
    }

    private var historyView: some View {
        ScrollViewReader { proxy in
            ScrollView {
                LazyVStack(alignment: .leading, spacing: 13) {
                    earlierSection
                    ForEach(model.items) { item in
                        ChatItemRow(
                            item: item,
                            canRetry: model.canRetry(errorId: item.id)
                        ) {
                            model.retry(errorId: item.id)
                        }
                            .id(ScrollTarget.item(item.id))
                    }
                    Color.clear
                        .frame(height: 1)
                        .id(ScrollTarget.bottom)
                }
                .padding(.top, 8)
                .padding(.bottom, 24)
                .limeReadableWidth(LimeLayout.chatMaxWidth)
                .padding(.horizontal, 16)
            }
            .scrollDismissesKeyboard(.interactively)
            .onScrollGeometryChange(for: Bool.self) { geometry in
                let visibleBottom = geometry.contentOffset.y + geometry.containerSize.height
                return geometry.contentSize.height - visibleBottom <= 100
            } action: { _, newValue in
                isNearBottom = newValue
            }
            .onAppear {
                guard !hasScrolledToBottom, !model.items.isEmpty else { return }
                scrollToBottom(proxy)
            }
            .onChange(of: model.items) { _, newItems in
                handleItemsChange(newItems, proxy: proxy)
            }
        }
    }

    @ViewBuilder
    private var earlierSection: some View {
        switch model.earlierState {
        case .loading:
            HStack(spacing: 8) {
                ProgressView()
                    .controlSize(.small)
                Text("正在加载更早历史…")
                    .limeFont(12.5)
                    .foregroundStyle(LimeTheme.ink2)
            }
            .frame(maxWidth: .infinity)
            .padding(.vertical, 6)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("正在加载更早历史")
        case .failed(let failure):
            VStack(alignment: .leading, spacing: 10) {
                FailureMessageView(failure: failure, titleSize: 13, hintSize: 11.5)

                Button {
                    loadEarlier()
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
                .accessibilityLabel("重试加载更早历史")
            }
            .padding(12)
            .limeGlassCard(cornerRadius: 18)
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
            }
        }
    }

    private func loadEarlier() {
        pendingAnchorId = model.items.first?.id
        model.loadEarlier()
    }

    private func scrollToBottom(_ proxy: ScrollViewProxy) {
        hasScrolledToBottom = true
        Task { @MainActor in
            await Task.yield()
            proxy.scrollTo(ScrollTarget.bottom, anchor: .bottom)
        }
    }

    private func handleItemsChange(_ newItems: [DisplayItem], proxy: ScrollViewProxy) {
        if let anchorId = pendingAnchorId, newItems.contains(where: { $0.id == anchorId }) {
            pendingAnchorId = nil
            Task { @MainActor in
                await Task.yield()
                proxy.scrollTo(ScrollTarget.item(anchorId), anchor: .top)
            }
            return
        }
        guard ChatAutoFollowPolicy.shouldFollow(
            hasScrolledToBottom: hasScrolledToBottom,
            isNearBottom: isNearBottom,
            hasPendingAnchor: pendingAnchorId != nil,
            hasNewItems: !newItems.isEmpty
        ) else { return }
        scrollToBottom(proxy)
    }
}

enum ChatAutoFollowPolicy {
    static func shouldFollow(
        hasScrolledToBottom: Bool,
        isNearBottom: Bool,
        hasPendingAnchor: Bool,
        hasNewItems: Bool
    ) -> Bool {
        guard !hasPendingAnchor, hasNewItems else { return false }
        return !hasScrolledToBottom || isNearBottom
    }
}

private enum ScrollTarget: Hashable {
    case item(String)
    case bottom
}

private struct ChatItemRow: View {
    let item: DisplayItem
    let canRetry: Bool
    let onRetry: () -> Void

    var body: some View {
        switch item {
        case .userMessage(let message):
            HStack(alignment: .top, spacing: 0) {
                Spacer(minLength: 44)
                Text(message.text)
                    .limeFont(15)
                    .foregroundStyle(LimeTheme.accentForeground)
                    .multilineTextAlignment(.leading)
                    .lineSpacing(3)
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
                    .textSelection(.enabled)
            }
            .accessibilityElement(children: .combine)
            .accessibilityLabel("用户消息：\(message.text)")
        case .assistantMessage(let message):
            MarkdownView(text: message.text)
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 4)
                .padding(.top, 2)
        case .thinking(let thinking):
            ProcessItemCard(
                presentation: .thinking(),
                detail: .thinking(thinking.text)
            )
        case .toolCall(let toolCall):
            ProcessItemCard(
                presentation: .toolCall(toolCall),
                detail: .tool(toolCall)
            )
        case .error(let errorItem):
            ChatErrorCard(item: errorItem, canRetry: canRetry, onRetry: onRetry)
        }
    }
}

private struct ProcessItemCard: View {
    enum Detail {
        case thinking(String)
        case tool(ChatToolCall)
    }

    let presentation: ProcessItemPresentation
    let detail: Detail
    @State private var isExpanded = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.easeInOut(duration: 0.18)) {
                    isExpanded.toggle()
                }
            } label: {
                header
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .combine)
            .accessibilityHint(isExpanded ? "收起" : "展开")

            if isExpanded {
                Divider()
                    .overlay(LimeTheme.line)
                    .padding(.top, 10)
                detailView
                    .padding(.top, 10)
            }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 12)
        .limeGlassCard(cornerRadius: 20)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 6) {
            HStack(alignment: dynamicTypeSize.isAccessibilitySize ? .top : .center, spacing: 9) {
                Image(systemName: iconName)
                    .limeFont(12, weight: .medium)
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 22, height: 22)
                    .background(
                        Circle()
                            .fill(LimeTheme.chipBackground)
                    )
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 2) {
                    Text(presentation.title)
                        .limeFont(13, weight: .semibold)
                        .foregroundStyle(LimeTheme.ink)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                        .fixedSize(horizontal: false, vertical: dynamicTypeSize.isAccessibilitySize)
                    Text(presentation.summary)
                        .limeFont(12)
                        .foregroundStyle(LimeTheme.ink2)
                        .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                        .fixedSize(horizontal: false, vertical: dynamicTypeSize.isAccessibilitySize)
                }

                Spacer(minLength: 6)

                if !dynamicTypeSize.isAccessibilitySize,
                   let status = presentation.toolStatus,
                   let statusText = presentation.statusText {
                    statusView(status, text: statusText)
                }

                Image(systemName: isExpanded ? "chevron.down" : "chevron.right")
                    .limeFont(11, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink3)
                    .accessibilityHidden(true)
            }

            if dynamicTypeSize.isAccessibilitySize,
               let status = presentation.toolStatus,
               let statusText = presentation.statusText {
                statusView(status, text: statusText)
                    .padding(.leading, 31)
            }
        }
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

    private func statusView(_ status: ChatToolCall.Status, text: String) -> some View {
        HStack(spacing: 4) {
            switch status {
            case .running:
                ProgressView()
                    .controlSize(.mini)
                    .tint(LimeTheme.ink2)
                    .accessibilityHidden(true)
            case .completed:
                Image(systemName: "checkmark.circle.fill")
                    .limeFont(11)
                    .foregroundStyle(LimeTheme.ok)
                    .accessibilityHidden(true)
            case .failed:
                Image(systemName: "exclamationmark.triangle.fill")
                    .limeFont(11)
                    .foregroundStyle(LimeTheme.danger)
                    .accessibilityHidden(true)
            }
            Text(text)
                .limeFont(11, weight: .semibold)
                .foregroundStyle(status == .failed ? LimeTheme.danger : LimeTheme.ink2)
                .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 1)
                .fixedSize(horizontal: false, vertical: dynamicTypeSize.isAccessibilitySize)
        }
    }

    @ViewBuilder
    private var detailView: some View {
        switch detail {
        case .thinking(let text):
            Text(text)
                .limeFont(13)
                .foregroundStyle(LimeTheme.ink2)
                .lineSpacing(4)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
        case .tool(let tool):
            VStack(alignment: .leading, spacing: 10) {
                if let input = tool.input {
                    detailBlock(title: "输入", text: input)
                }
                if let output = tool.output {
                    detailBlock(
                        title: tool.status == .failed ? "错误" : "输出",
                        text: output,
                        isError: tool.status == .failed
                    )
                }
            }
        }
    }

    private func detailBlock(title: String, text: String, isError: Bool = false) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(title)
                .limeFont(11, weight: .semibold)
                .foregroundStyle(LimeTheme.ink3)
            Text(text)
                .limeFont(12, design: .monospaced)
                .foregroundStyle(isError ? LimeTheme.danger : LimeTheme.ink2)
                .lineSpacing(3)
                .frame(maxWidth: .infinity, alignment: .leading)
                .textSelection(.enabled)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(LimeTheme.fieldBackground)
        )
    }
}

private struct FailureMessageView: View {
    let failure: LoadFailure
    var titleSize: CGFloat = 14
    var hintSize: CGFloat = 12

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .limeFont(15)
                .foregroundStyle(LimeTheme.danger)
                .padding(.top, 1)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(failure.message)
                    .limeFont(titleSize)
                    .foregroundStyle(LimeTheme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                if let hint = failure.hint, !hint.isEmpty {
                    Text(hint)
                        .limeFont(hintSize)
                        .foregroundStyle(LimeTheme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .accessibilityElement(children: .combine)
    }
}

private struct ChatErrorCard: View {
    let item: ChatErrorItem
    let canRetry: Bool
    let onRetry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .limeFont(14)
                    .foregroundStyle(LimeTheme.danger)
                    .padding(.top, 1)
                    .accessibilityHidden(true)
                VStack(alignment: .leading, spacing: 3) {
                    Text("本回合运行失败")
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
        .padding(14)
        .limeGlassCard(cornerRadius: 18)
    }
}
