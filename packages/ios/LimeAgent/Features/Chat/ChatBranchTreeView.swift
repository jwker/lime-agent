import SwiftUI

private struct BranchTreeLoadKey: Hashable {
    let refreshToken: Int
    let showProcess: Bool
}

private enum BranchTreeLoadState: Equatable {
    case loading
    case ready
    case failed(LoadFailure)
}

private enum BranchTreeAction: Identifiable, Equatable {
    case navigate(entryId: String, isUserMessage: Bool)
    case fork(entryId: String)

    var id: String {
        switch self {
        case .navigate(let entryId, _):
            return "navigate:\(entryId)"
        case .fork(let entryId):
            return "fork:\(entryId)"
        }
    }
}

private enum BranchTreeGeometry {
    static let nodeCenterY: CGFloat = 16
    static let baseColumnX: CGFloat = 24
    static let columnStep: CGFloat = 22
    static let nodeSize: CGFloat = 18
    static let contentInset: CGFloat = 30

    static func columnX(_ column: Int) -> CGFloat {
        baseColumnX + CGFloat(column) * columnStep
    }
}

struct ChatBranchTreeView: View {
    let model: ChatModel
    let refreshToken: Int
    let onNavigateCompleted: (String?) -> Void
    let onForked: (ForkChatSessionResponse) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.colorScheme) private var colorScheme
    @State private var showProcess = false
    @State private var roots: [ChatTreeNode] = []
    @State private var collapsed: Set<String> = []
    @State private var status: BranchTreeLoadState = .loading
    @State private var loadGeneration = 0
    @State private var branchAction: BranchTreeAction?
    @State private var actionBusy = false
    @State private var errorMessage: String?

    private var isRunning: Bool {
        model.isRunning || model.isStopping
    }

    private var rows: [ChatBranchTreeRow] {
        ChatBranchTreeLayout.rows(roots: roots, collapsed: collapsed)
    }

    private var inactiveLineColor: Color {
        colorScheme == .dark
            ? Color.white.opacity(0.22)
            : Color(red: 0.79, green: 0.78, blue: 0.76)
    }

    var body: some View {
        NavigationStack {
            VStack(spacing: 0) {
                if isRunning {
                    Text("当前回复正在运行，切换或分支前会先停止回复。")
                        .limeFont(12)
                        .foregroundStyle(LimeTheme.ink2)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 16)
                        .padding(.vertical, 8)
                        .background(LimeTheme.chipBackground)
                }

                Toggle("显示过程项", isOn: $showProcess)
                    .font(.subheadline)
                    .tint(LimeTheme.accent)
                    .padding(.horizontal, 16)
                    .padding(.vertical, 8)
                    .accessibilityIdentifier("branch-process-toggle")

                Divider()

                content
            }
            .background(LimeTheme.readingCard.ignoresSafeArea())
            .navigationTitle("分支树")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") {
                        dismiss()
                    }
                    .accessibilityIdentifier("branch-tree-close")
                }
            }
            .task(id: BranchTreeLoadKey(refreshToken: refreshToken, showProcess: showProcess)) {
                await load()
            }
            .confirmationDialog(
                branchActionTitle,
                isPresented: Binding(
                    get: { branchAction != nil },
                    set: { visible in
                        if !visible { branchAction = nil }
                    }
                ),
                titleVisibility: .visible,
                presenting: branchAction
            ) { action in
                branchActionButtons(action)
            } message: { action in
                Text(branchActionMessage(action))
            }
            .alert(
                "分支操作失败",
                isPresented: Binding(
                    get: { errorMessage != nil },
                    set: { visible in
                        if !visible { errorMessage = nil }
                    }
                )
            ) {
                Button("好", role: .cancel) {}
            } message: {
                Text(errorMessage ?? "")
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    @ViewBuilder
    private var content: some View {
        switch status {
        case .loading:
            ProgressView("正在加载分支树…")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed(let failure):
            ContentUnavailableView {
                Label("无法加载分支树", systemImage: "exclamationmark.triangle")
            } description: {
                Text(failure.displayText)
            } actions: {
                Button("重试") {
                    Task { await load() }
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .accessibilityIdentifier("branch-tree-retry")
            }
        case .ready:
            if rows.isEmpty {
                ContentUnavailableView {
                    Label("没有可切换的分支", systemImage: "arrow.triangle.branch")
                } description: {
                    Text("发送消息后会在这里显示分支结构。")
                }
            } else {
                ScrollView {
                    LazyVStack(alignment: .leading, spacing: 0) {
                        ForEach(rows) { row in
                            branchRow(row)
                        }
                    }
                    .padding(.vertical, 6)
                }
            }
        }
    }

    private func branchRow(_ row: ChatBranchTreeRow) -> some View {
        let text = ChatBranchTreeLayout.splitText(node: row.node)
        let nodeX = BranchTreeGeometry.columnX(row.depth)
        let leading = nodeX + BranchTreeGeometry.contentInset

        return ZStack(alignment: .topLeading) {
            HStack(alignment: .top, spacing: 4) {
                Button {
                    selectRow(row)
                } label: {
                    VStack(alignment: .leading, spacing: 3) {
                        HStack(spacing: 6) {
                            Text(text.title)
                                .limeFont(14, weight: row.node.isActive ? .semibold : .medium)
                                .foregroundStyle(
                                    row.node.isActive ? LimeTheme.ink : LimeTheme.ink2
                                )
                                .lineLimit(row.isCollapsed ? 1 : (text.preview == nil ? 2 : 1))
                                .multilineTextAlignment(.leading)
                            if row.isCollapsed {
                                Text("· \(row.hiddenCount)")
                                    .limeFont(12)
                                    .foregroundStyle(LimeTheme.ink3)
                            }
                            Spacer(minLength: 4)
                            if let createdAt = row.node.createdAt {
                                Text(RelativeTime.format(createdAt))
                                    .limeFont(11)
                                    .foregroundStyle(LimeTheme.ink3)
                            }
                            if row.node.isCurrent {
                                Text("当前")
                                    .limeFont(10, weight: .semibold)
                                    .foregroundStyle(LimeTheme.accentForeground)
                                    .padding(.horizontal, 7)
                                    .padding(.vertical, 2)
                                    .background(LimeTheme.accent, in: Capsule())
                            }
                        }
                        .frame(minHeight: 20, alignment: .center)

                        if !row.isCollapsed, let preview = text.preview {
                            Text(preview)
                                .limeFont(12.5)
                                .foregroundStyle(
                                    row.node.isActive ? LimeTheme.ink2 : LimeTheme.ink3
                                )
                                .multilineTextAlignment(.leading)
                                .lineSpacing(2)
                                .lineLimit(2)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(actionBusy)
                .accessibilityLabel(accessibilityLabel(row, text: text))
                .accessibilityValue(
                    row.node.isCurrent
                        ? "当前节点"
                        : (row.node.isActive ? "活动分支节点" : "其他分支节点")
                )
                .accessibilityHint(
                    row.node.kind == .userMessage
                        ? "切换并编辑这条用户消息"
                        : "切换到该分支"
                )
                .accessibilityIdentifier("branch-node-\(row.entryId)")

                if row.node.kind == .userMessage {
                    Button {
                        guard !actionBusy else { return }
                        branchAction = .fork(entryId: row.entryId)
                    } label: {
                        Image(systemName: "arrow.triangle.branch")
                            .font(.system(size: 15, weight: .medium))
                            .foregroundStyle(
                                row.node.isActive ? LimeTheme.ink2 : LimeTheme.ink3
                            )
                            .frame(width: 30, height: 30)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(actionBusy)
                    .padding(.top, -5)
                    .padding(.trailing, -4)
                    .accessibilityLabel("切出新会话")
                    .accessibilityIdentifier("branch-fork-\(row.entryId)")
                }
            }
            .padding(.leading, leading)
            .padding(.trailing, 12)
            .padding(.top, 6)
            .padding(.bottom, row.isCollapsed ? 10 : 8)

            ChatBranchNodeMarker(
                row: row,
                nodeCenterY: BranchTreeGeometry.nodeCenterY,
                diameter: BranchTreeGeometry.nodeSize
            )
            .offset(
                x: nodeX - BranchTreeGeometry.nodeSize / 2,
                y: BranchTreeGeometry.nodeCenterY - BranchTreeGeometry.nodeSize / 2
            )

            if row.isBranchHead {
                Button {
                    toggleCollapse(row)
                } label: {
                    Image(systemName: row.isCollapsed ? "chevron.right" : "chevron.down")
                        .font(.system(size: 9, weight: .semibold))
                        .foregroundStyle(LimeTheme.ink2)
                        .frame(width: 16, height: 26)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .disabled(actionBusy)
                .offset(x: nodeX + 10, y: BranchTreeGeometry.nodeCenterY - 13)
                .accessibilityLabel(row.isCollapsed ? "展开分支" : "折叠分支")
                .accessibilityValue(row.isCollapsed ? "已折叠" : "已展开")
                .accessibilityIdentifier("branch-collapse-\(row.entryId)")
            }
        }
        .background {
            GeometryReader { geometry in
                ZStack(alignment: .topLeading) {
                    if row.node.isCurrent {
                        let gutter = min(nodeX + 12, geometry.size.width)
                        LimeTheme.chipBackground
                            .frame(
                                width: max(geometry.size.width - gutter, 0),
                                height: geometry.size.height
                            )
                            .offset(x: gutter)
                    }
                    ChatBranchTreeRowLines(
                        row: row,
                        nodeCenterY: BranchTreeGeometry.nodeCenterY,
                        inactiveLineColor: inactiveLineColor,
                        activeLineColor: activeLineColor
                    )
                    .frame(width: geometry.size.width, height: geometry.size.height)
                }
            }
        }
        .overlay(alignment: .leading) {
            if row.node.isCurrent {
                Rectangle()
                    .fill(LimeTheme.accent)
                    .frame(width: 2)
            }
        }
    }

    private var activeLineColor: Color {
        colorScheme == .dark ? LimeTheme.ink : LimeTheme.ink
    }

    private func accessibilityLabel(
        _ row: ChatBranchTreeRow,
        text: ChatBranchNodeText
    ) -> String {
        let label = nodeLabel(row)
        let branch = row.node.isCurrent ? "当前节点" : (row.node.isActive ? "活动分支" : "其他分支")
        return "\(label)，\(text.title)，\(branch)"
    }

    private func nodeLabel(_ row: ChatBranchTreeRow) -> String {
        switch row.node.kind {
        case .userMessage:
            return "用户"
        case .assistantMessage:
            return "助手"
        case .process:
            return row.node.title ?? "过程项"
        case .branchSummary:
            return "分支摘要"
        case .compaction:
            return "上下文压缩"
        }
    }

    private func toggleCollapse(_ row: ChatBranchTreeRow) {
        guard !actionBusy else { return }
        var next = collapsed
        if next.contains(row.entryId) {
            next.remove(row.entryId)
        } else {
            next.insert(row.entryId)
        }
        collapsed = next
    }

    private func selectRow(_ row: ChatBranchTreeRow) {
        guard !actionBusy else { return }
        if row.node.isCurrent && row.node.kind != .userMessage { return }
        branchAction = .navigate(
            entryId: row.entryId,
            isUserMessage: row.node.kind == .userMessage
        )
    }

    private var branchActionTitle: String {
        switch branchAction {
        case .navigate(_, true):
            return "编辑此消息并切换分支"
        case .navigate:
            return "切换分支"
        case .fork:
            return "切出新会话"
        case nil:
            return ""
        }
    }

    private func branchActionMessage(_ action: BranchTreeAction) -> String {
        let base: String
        switch action {
        case .navigate(_, let isUserMessage):
            base = isUserMessage
                ? "将切换到这条用户消息之前，并把消息文本填入输入框；发送修改后的消息会创建新分支。"
                : "将切换到该分支节点，并在它之后继续对话。"
        case .fork:
            base = "将保留这条用户消息之前的历史并创建独立新会话，消息文本会填入输入框；原会话保持不变。"
        }
        if isRunning {
            return "\(base)\n\n当前回复正在运行，继续将先停止当前回复。"
        }
        return base
    }

    @ViewBuilder
    private func branchActionButtons(_ action: BranchTreeAction) -> some View {
        switch action {
        case .navigate(let entryId, _):
            Button("切换") {
                branchAction = nil
                Task { await navigate(entryId: entryId, summarize: false) }
            }
            Button("生成摘要并切换") {
                branchAction = nil
                Task { await navigate(entryId: entryId, summarize: true) }
            }
        case .fork(let entryId):
            Button("继续") {
                branchAction = nil
                Task { await fork(entryId: entryId) }
            }
        }
        Button("取消", role: .cancel) {
            branchAction = nil
        }
    }

    private func load() async {
        loadGeneration += 1
        let generation = loadGeneration
        status = .loading
        do {
            let response = try await model.fetchChatTree(showProcess: showProcess)
            guard !Task.isCancelled, generation == loadGeneration else { return }
            roots = response.roots
            collapsed = ChatBranchTreeLayout.pruneCollapsed(
                response.roots,
                collapsed: collapsed
            )
            status = .ready
        } catch is CancellationError {
            return
        } catch {
            guard !Task.isCancelled, generation == loadGeneration else { return }
            status = .failed(LoadFailure(error as? LimeError ?? .network))
        }
    }

    @MainActor
    private func navigate(entryId: String, summarize: Bool) async {
        guard !actionBusy else { return }
        actionBusy = true
        defer { actionBusy = false }
        await model.stopForBranch()
        do {
            let result = try await model.navigateChatTree(
                entryId: entryId,
                summarize: summarize
            )
            onNavigateCompleted(result.editorText)
        } catch {
            errorMessage = error.displayMessage(fallback: "切换分支失败。")
        }
    }

    @MainActor
    private func fork(entryId: String) async {
        guard !actionBusy else { return }
        actionBusy = true
        defer { actionBusy = false }
        await model.stopForBranch()
        do {
            let response = try await model.forkChatSession(entryId: entryId)
            onForked(response)
        } catch {
            errorMessage = error.displayMessage(fallback: "切出新会话失败。")
        }
    }
}

private struct ChatBranchTreeRowLines: View {
    let row: ChatBranchTreeRow
    let nodeCenterY: CGFloat
    let inactiveLineColor: Color
    let activeLineColor: Color

    var body: some View {
        Canvas { context, size in
            for line in row.topLines {
                let x = ChatBranchGeometry.columnX(line.column)
                var path = Path()
                path.move(to: CGPoint(x: x, y: 0))
                path.addLine(to: CGPoint(x: x, y: nodeCenterY))
                context.stroke(
                    path,
                    with: .color(line.active ? activeLineColor : inactiveLineColor),
                    style: StrokeStyle(
                        lineWidth: line.active ? 1.5 : 1,
                        lineCap: .butt
                    )
                )
            }
            for line in row.bottomLines {
                let x = ChatBranchGeometry.columnX(line.column)
                var path = Path()
                path.move(to: CGPoint(x: x, y: nodeCenterY))
                path.addLine(to: CGPoint(x: x, y: size.height))
                context.stroke(
                    path,
                    with: .color(line.active ? activeLineColor : inactiveLineColor),
                    style: StrokeStyle(
                        lineWidth: line.active ? 1.5 : 1,
                        lineCap: .butt
                    )
                )
            }
            if let elbow = row.elbow {
                let from = ChatBranchGeometry.columnX(elbow.fromColumn)
                let to = ChatBranchGeometry.columnX(elbow.toColumn)
                var path = Path()
                path.move(to: CGPoint(x: from, y: nodeCenterY))
                path.addLine(to: CGPoint(x: to, y: nodeCenterY))
                context.stroke(
                    path,
                    with: .color(elbow.active ? activeLineColor : inactiveLineColor),
                    style: StrokeStyle(
                        lineWidth: elbow.active ? 1.5 : 1,
                        lineCap: .butt
                    )
                )
            }
        }
        .allowsHitTesting(false)
    }
}

private typealias ChatBranchGeometry = BranchTreeGeometry

private struct ChatBranchNodeMarker: View {
    let row: ChatBranchTreeRow
    let nodeCenterY: CGFloat
    let diameter: CGFloat

    var body: some View {
        ZStack {
            Circle()
                .fill(background)
            if !row.node.isActive || !isUser {
                Circle()
                    .stroke(borderColor, lineWidth: 1)
            }
            Image(systemName: symbolName)
                .font(.system(size: 9, weight: .semibold))
                .foregroundStyle(symbolColor)
        }
        .frame(width: diameter, height: diameter)
        .allowsHitTesting(false)
    }

    private var isUser: Bool {
        row.node.kind == .userMessage
    }

    private var background: Color {
        if isUser {
            return row.node.isActive ? LimeTheme.accent : LimeTheme.ink3.opacity(0.38)
        }
        if row.node.isActive {
            return LimeTheme.readingCard
        }
        return LimeTheme.chipBackground
    }

    private var borderColor: Color {
        row.node.isActive ? LimeTheme.accent : LimeTheme.ink3.opacity(0.35)
    }

    private var symbolColor: Color {
        if isUser {
            return row.node.isActive ? LimeTheme.accentForeground : Color.white
        }
        return row.node.isActive ? LimeTheme.ink : LimeTheme.ink3
    }

    private var symbolName: String {
        switch row.node.kind {
        case .userMessage:
            return "person.fill"
        case .assistantMessage:
            return "sparkles"
        case .process:
            return "gearshape.fill"
        case .branchSummary:
            return "arrow.triangle.branch"
        case .compaction:
            return "rectangle.compress.vertical"
        }
    }
}

extension Error {
    func displayMessage(fallback: String) -> String {
        if let lime = self as? LimeError {
            let failure = LoadFailure(lime)
            if !failure.displayText.isEmpty {
                return failure.displayText
            }
        }
        return fallback
    }
}
