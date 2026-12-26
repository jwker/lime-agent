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
    static let laneStart: CGFloat = 15
    static let laneStep: CGFloat = 17
    static let laneTrailingGap: CGFloat = 18
    static let nodeCenterY: CGFloat = 16
    static let nodeSize: CGFloat = 12

    static func laneX(_ lane: Int) -> CGFloat {
        laneStart + CGFloat(lane) * laneStep
    }

    static func gutter(maxLane: Int) -> CGFloat {
        laneStart + CGFloat(maxLane) * laneStep + laneTrailingGap
    }
}

private struct BranchTreeRowFramePreferenceKey: PreferenceKey {
    static var defaultValue: [String: CGRect] { [:] }

    static func reduce(
        value: inout [String: CGRect],
        nextValue: () -> [String: CGRect]
    ) {
        value.merge(nextValue(), uniquingKeysWith: { _, latest in latest })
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
    @State private var rowFrames: [String: CGRect] = [:]

    private var isRunning: Bool {
        model.isRunning || model.isStopping
    }

    private var graph: ChatBranchTreeGraph {
        ChatBranchTreeLayout.graph(roots: roots, collapsed: collapsed)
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
            let currentGraph = graph
            if currentGraph.rows.isEmpty {
                ContentUnavailableView {
                    Label("没有可切换的分支", systemImage: "arrow.triangle.branch")
                } description: {
                    Text("发送消息后会在这里显示分支结构。")
                }
            } else {
                let gutter = BranchTreeGeometry.gutter(maxLane: currentGraph.maxLane)
                ScrollView {
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(currentGraph.rows) { row in
                            branchRow(row, gutter: gutter)
                                .background(
                                    GeometryReader { geometry in
                                        Color.clear.preference(
                                            key: BranchTreeRowFramePreferenceKey.self,
                                            value: [
                                                row.id: geometry.frame(
                                                    in: .named("branchTreeContent")
                                                ),
                                            ]
                                        )
                                    }
                                )
                        }
                    }
                    .coordinateSpace(name: "branchTreeContent")
                    .background(alignment: .topLeading) {
                        BranchTreeEdgesCanvas(
                            edges: currentGraph.edges,
                            rowFrames: rowFrames,
                            activeColor: LimeTheme.accent,
                            inactiveColor: inactiveLineColor
                        )
                        .frame(width: gutter)
                    }
                    .onPreferenceChange(BranchTreeRowFramePreferenceKey.self) { frames in
                        rowFrames = frames
                    }
                    .padding(.vertical, 4)
                }
            }
        }
    }

    private func inactiveLineColor(_ lane: Int) -> Color {
        switch lane {
        case 0, 1:
            return LimeTheme.ink3.opacity(0.68)
        case 2:
            return LimeTheme.ink3.opacity(0.54)
        default:
            return LimeTheme.ink3.opacity(0.42)
        }
    }

    private func branchRow(
        _ row: ChatBranchTreeRow,
        gutter: CGFloat
    ) -> some View {
        let text = ChatBranchTreeLayout.splitText(node: row.node)
        let nodeX = BranchTreeGeometry.laneX(row.lane)
        let isCurrent = row.node.isCurrent

        return ZStack(alignment: .topLeading) {
            HStack(alignment: .top, spacing: 0) {
                Color.clear
                    .frame(width: gutter)

                HStack(alignment: .top, spacing: 4) {
                    chevronView(row)

                    Button {
                        selectRow(row)
                    } label: {
                        VStack(alignment: .leading, spacing: 3) {
                            HStack(spacing: 6) {
                                Text(text.title)
                                    .limeFont(
                                        14,
                                        weight: row.node.isActive ? .semibold : .medium
                                    )
                                    .foregroundStyle(
                                        row.node.isActive ? LimeTheme.ink : LimeTheme.ink2
                                    )
                                    .lineLimit(
                                        row.isCollapsed
                                            ? 1
                                            : (text.preview == nil ? 2 : 1)
                                    )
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
                                if isCurrent {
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
                        isCurrent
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
                .padding(.top, 6)
                .padding(.bottom, 8)
                .padding(.trailing, 12)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(isCurrent ? LimeTheme.chipBackground : Color.clear)
                .overlay(alignment: .leading) {
                    if isCurrent {
                        Rectangle()
                            .fill(LimeTheme.accent)
                            .frame(width: 2)
                    }
                }
            }

            ChatBranchNodeMarker(row: row)
                .frame(
                    width: BranchTreeGeometry.nodeSize,
                    height: BranchTreeGeometry.nodeSize
                )
                .offset(
                    x: nodeX - BranchTreeGeometry.nodeSize / 2,
                    y: BranchTreeGeometry.nodeCenterY - BranchTreeGeometry.nodeSize / 2
                )
        }
    }

    @ViewBuilder
    private func chevronView(_ row: ChatBranchTreeRow) -> some View {
        if row.isBranchHead {
            Button {
                toggleCollapse(row)
            } label: {
                Image(systemName: row.isCollapsed ? "chevron.right" : "chevron.down")
                    .font(.system(size: 9, weight: .semibold))
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 16, height: 20)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .disabled(actionBusy)
            .accessibilityLabel(row.isCollapsed ? "展开分支" : "折叠分支")
            .accessibilityValue(row.isCollapsed ? "已折叠" : "已展开")
            .accessibilityIdentifier("branch-collapse-\(row.entryId)")
        } else {
            Color.clear
                .frame(width: 16, height: 20)
        }
    }

    private func accessibilityLabel(
        _ row: ChatBranchTreeRow,
        text: ChatBranchNodeText
    ) -> String {
        let label = nodeLabel(row)
        let branch = row.node.isCurrent
            ? "当前节点"
            : (row.node.isActive ? "活动分支" : "其他分支")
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

private struct BranchTreeEdgesCanvas: View {
    let edges: [ChatBranchTreeEdge]
    let rowFrames: [String: CGRect]
    let activeColor: Color
    let inactiveColor: (Int) -> Color

    var body: some View {
        Canvas { context, _ in
            for edge in edges {
                guard
                    let fromFrame = rowFrames[edge.fromRowId],
                    let toFrame = rowFrames[edge.toRowId]
                else { continue }
                let from = CGPoint(
                    x: BranchTreeGeometry.laneX(edge.fromLane),
                    y: fromFrame.minY + BranchTreeGeometry.nodeCenterY
                )
                let to = CGPoint(
                    x: BranchTreeGeometry.laneX(edge.toLane),
                    y: toFrame.minY + BranchTreeGeometry.nodeCenterY
                )
                var path = Path()
                path.move(to: from)
                if abs(from.x - to.x) < 0.5 {
                    path.addLine(to: to)
                } else {
                    let gap = min(max(to.y - from.y, 12), 26)
                    path.addCurve(
                        to: CGPoint(x: to.x, y: from.y + gap),
                        control1: CGPoint(x: from.x, y: from.y + gap * 0.55),
                        control2: CGPoint(x: to.x, y: from.y + gap * 0.45)
                    )
                    path.addLine(to: to)
                }
                context.stroke(
                    path,
                    with: .color(edge.active ? activeColor : inactiveColor(edge.toLane)),
                    style: StrokeStyle(
                        lineWidth: edge.active ? 2 : 1.5,
                        lineCap: .round,
                        lineJoin: .round
                    )
                )
            }
        }
        .allowsHitTesting(false)
    }
}

private struct ChatBranchNodeMarker: View {
    let row: ChatBranchTreeRow

    private var isUser: Bool {
        row.node.kind == .userMessage
    }

    private var isProcessLike: Bool {
        row.node.kind == .process ||
            row.node.kind == .branchSummary ||
            row.node.kind == .compaction
    }

    var body: some View {
        Group {
            if isProcessLike {
                Rectangle()
                    .fill(
                        row.node.isActive
                            ? LimeTheme.accent
                            : LimeTheme.ink3.opacity(0.4)
                    )
                    .frame(width: 6, height: 6)
                    .rotationEffect(.degrees(45))
            } else if isUser {
                Circle()
                    .fill(
                        row.node.isActive
                            ? LimeTheme.accent
                            : LimeTheme.ink3.opacity(0.38)
                    )
            } else {
                ZStack {
                    Circle()
                        .fill(LimeTheme.readingCard)
                    Circle()
                        .stroke(
                            row.node.isActive
                                ? LimeTheme.accent
                                : LimeTheme.ink3.opacity(0.42),
                            lineWidth: 1.5
                        )
                    if row.node.isActive {
                        Circle()
                            .fill(LimeTheme.accent)
                            .frame(width: 4, height: 4)
                    }
                }
            }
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
