import SwiftUI

struct AgentDetailView: View {
    let agentName: String
    let home: HomeModel

    @State private var model: AgentDetailModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(agentId: String, agentName: String, home: HomeModel) {
        self.agentName = agentName
        self.home = home
        _model = State(initialValue: home.makeAgentDetailModel(agentId: agentId))
    }

    var body: some View {
        ZStack {
            LimeAmbientBackground()
            content
        }
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if case .loaded(let detail) = model.state {
                    Menu {
                        Button {
                            home.openAgentEdit(agentId: detail.config.id)
                        } label: {
                            Label("编辑", systemImage: "pencil")
                        }
                        Button {
                            model.openCopy()
                        } label: {
                            Label("复制", systemImage: "doc.on.doc")
                        }
                        Button {
                            model.openArchive()
                        } label: {
                            Label("归档", systemImage: "archivebox")
                        }
                    } label: {
                        Image(systemName: "ellipsis")
                    }
                    .accessibilityLabel("更多操作")
                    .disabled(model.isSyncing || model.isCopying || model.isArchiving)
                }
            }
        }
        .overlay {
            if case .loaded(let detail) = model.state {
                if model.isCopySheetPresented {
                    CopyAgentDialogView(
                        model: model,
                        config: detail.config,
                        onSubmit: {
                            home.launch { await model.submitCopy() }
                        }
                    )
                } else if model.isArchiveDialogPresented {
                    ArchiveAgentDialogView(
                        model: model,
                        config: detail.config,
                        onConfirm: {
                            home.launch { await model.confirmArchive() }
                        }
                    )
                }
            }
        }
        .animation(.easeOut(duration: 0.16), value: model.isCopySheetPresented)
        .animation(.easeOut(duration: 0.16), value: model.isArchiveDialogPresented)
        .task(id: home.agentDetailRefreshToken) { await model.load() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            loadingView
        case .failed(let failure):
            failedView(failure)
        case .loaded(let detail):
            detailView(detail)
        }
    }

    private var loadingView: some View {
        VStack(spacing: 10) {
            ProgressView()
            Text("正在加载 Agent 详情…")
                .limeFont(13)
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("正在加载 Agent 详情")
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ScrollView {
            LoadFailureCard(
                failure: failure,
                onRetry: { home.launch { await model.load() } },
                onBack: { dismiss() }
            )
        }
    }

    private func detailView(_ detail: AgentDetail) -> some View {
        let config = detail.config
        return ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                headerView(config)

                actionsCard(config)

                if let message = model.syncSuccessMessage {
                    syncSuccessView(message)
                }

                if let failure = model.syncError {
                    AgentActionErrorView(failure: failure)
                }

                if !detail.warnings.isEmpty {
                    warningsView(detail.warnings)
                }

                AgentSectionCard("基础信息") {
                    VStack(alignment: .leading, spacing: 10) {
                        DetailField(label: "id", value: config.id, monospaced: true)
                        DetailField(label: "名称", value: config.name)
                        DetailField(label: "描述", value: config.description)
                        DetailField(label: "模型", value: config.model, monospaced: true)
                        DetailField(label: "思考强度", value: config.thinking, monospaced: true)
                        DetailField(label: "类型", value: kindText(config))
                        DetailField(label: "运行方式", value: config.runtime, monospaced: true)
                    }
                }

                AgentSectionCard("提示词") {
                    VStack(alignment: .leading, spacing: 12) {
                        VStack(alignment: .leading, spacing: 4) {
                            Text("系统提示词")
                                .limeFont(11.5, weight: .semibold)
                                .foregroundStyle(LimeTheme.ink3)
                            if config.prompt.isEmpty {
                                Text("无")
                                    .limeFont(13.5)
                                    .foregroundStyle(LimeTheme.ink2)
                            } else {
                                DetailCodeBlock(text: config.prompt)
                            }
                        }
                        DetailField(label: "Prompt 模式", value: config.promptMode, monospaced: true)
                    }
                }

                AgentSectionCard("工具") {
                    if config.tools.isEmpty {
                        Text("无")
                            .limeFont(13.5)
                            .foregroundStyle(LimeTheme.ink2)
                    } else {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(Array(config.tools.enumerated()), id: \.offset) { _, tool in
                                Text(tool)
                                    .limeFont(12.5, design: .monospaced)
                                    .foregroundStyle(LimeTheme.ink)
                                    .fixedSize(horizontal: false, vertical: true)
                                    .textSelection(.enabled)
                                    .padding(.horizontal, 10)
                                    .padding(.vertical, 6)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                                    .background(
                                        RoundedRectangle(cornerRadius: 10, style: .continuous)
                                            .fill(LimeTheme.chipBackground)
                                    )
                            }
                        }
                    }
                }

                AgentSectionCard("扩展与技能") {
                    VStack(alignment: .leading, spacing: 12) {
                        pathField(label: "扩展路径", paths: config.extensions)
                        pathField(label: "技能路径", paths: config.skills)
                    }
                }

                AgentSectionCard("输入输出模式") {
                    VStack(alignment: .leading, spacing: 12) {
                        schemaField(label: "输入 Schema", schema: config.inputSchema)
                        schemaField(label: "输出 Schema", schema: config.outputSchema)
                    }
                }

                if detail.hasUnknownFields {
                    AgentSectionCard("未知配置字段") {
                        VStack(alignment: .leading, spacing: 8) {
                            DetailCodeBlock(text: detail.unknownFieldsJSON)
                            Text("这些字段页面不认识，保存时会原样保留。")
                                .limeFont(12)
                                .foregroundStyle(LimeTheme.ink2)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
            .limeReadableWidth(LimeLayout.contentMaxWidth)
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
    }

    private func headerView(_ config: AgentConfig) -> some View {
        VStack(spacing: 0) {
            AgentAvatarView(agentId: config.id, icon: config.icon, size: 64)
                .accessibilityHidden(true)

            Text(config.name)
                .limeFont(26, weight: .bold)
                .foregroundStyle(LimeTheme.ink)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .padding(.top, 12)

            ViewThatFits(in: .horizontal) {
                HStack(spacing: 7) {
                    metaId(config)
                    modelChip(config)
                }
                VStack(spacing: 6) {
                    metaId(config)
                    modelChip(config)
                }
            }
            .padding(.top, 6)

            if !config.description.isEmpty {
                Text(config.description)
                    .limeFont(13.5)
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                    .padding(.top, 8)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 6)
        .padding(.horizontal, 8)
        .padding(.bottom, 18)
    }

    private func metaId(_ config: AgentConfig) -> some View {
        Text(config.id)
            .limeFont(12, design: .monospaced)
            .foregroundStyle(LimeTheme.ink2)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
    }

    private func modelChip(_ config: AgentConfig) -> some View {
        Text(config.model)
            .limeFont(11.5, weight: .semibold)
            .foregroundStyle(LimeTheme.ink2)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 9)
            .padding(.vertical, 4)
            .frame(minHeight: 24)
            .background(
                RoundedRectangle(cornerRadius: 8, style: .continuous)
                    .fill(LimeTheme.chipBackground)
            )
    }

    private func actionsCard(_ config: AgentConfig) -> some View {
        VStack(spacing: 9) {
            Button {
                home.startSession(agentId: config.id, agentName: config.name)
            } label: {
                actionLabel("开始会话", systemImage: "play.fill", height: 46)
                    .foregroundStyle(LimeTheme.accentForeground)
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .accessibilityLabel("开始会话")
            .accessibilityHint("与 \(config.name) 开始新会话")

            if stacksActionsVertically {
                VStack(spacing: 9) {
                    filesActionButton(config)
                    syncActionButton(config)
                    copyActionButton
                    editActionButton(config)
                    archiveActionButton
                }
            } else {
                HStack(spacing: 8) {
                    filesActionButton(config)
                    syncActionButton(config)
                    copyActionButton
                }
                HStack(spacing: 8) {
                    editActionButton(config)
                    archiveActionButton
                }
            }
        }
        .padding(.horizontal, 2)
        .accessibilityElement(children: .contain)
    }

    private var stacksActionsVertically: Bool {
        dynamicTypeSize.isAccessibilitySize || dynamicTypeSize == .xxxLarge
    }

    private func filesActionButton(_ config: AgentConfig) -> some View {
        Button {
            home.openAgentFiles(agentId: config.id, agentName: config.name)
        } label: {
            actionLabel("文件", systemImage: "folder")
        }
        .buttonStyle(.glass)
        .tint(LimeTheme.ink)
        .accessibilityLabel("文件")
        .accessibilityHint("打开 workspace 目录")
    }

    private func syncActionButton(_ config: AgentConfig) -> some View {
        Button {
            home.launch { await model.sync() }
        } label: {
            actionLabel(
                model.isSyncing ? "同步中…" : "同步",
                systemImage: "arrow.triangle.2.circlepath"
            )
        }
        .buttonStyle(.glass)
        .tint(LimeTheme.ink)
        .disabled(model.isSyncing || model.isArchiving || model.isCopying)
        .accessibilityLabel(model.isSyncing ? "正在同步" : "同步")
    }

    private var copyActionButton: some View {
        Button {
            model.openCopy()
        } label: {
            actionLabel("复制", systemImage: "doc.on.doc")
        }
        .buttonStyle(.glass)
        .tint(LimeTheme.ink)
        .disabled(model.isCopying || model.isArchiving || model.isSyncing)
        .accessibilityLabel("复制")
        .accessibilityHint("复制为新的 Agent")
    }

    private func editActionButton(_ config: AgentConfig) -> some View {
        Button {
            home.openAgentEdit(agentId: config.id)
        } label: {
            actionLabel("编辑", systemImage: "pencil")
        }
        .buttonStyle(.glass)
        .tint(LimeTheme.ink)
        .disabled(model.isSyncing || model.isCopying || model.isArchiving)
        .accessibilityLabel("编辑")
    }

    private var archiveActionButton: some View {
        Button {
            model.openArchive()
        } label: {
            actionLabel("归档", systemImage: "archivebox")
        }
        .buttonStyle(.glass)
        .tint(LimeTheme.danger)
        .disabled(model.isCopying || model.isArchiving || model.isSyncing)
        .accessibilityLabel("归档")
        .accessibilityHint("将 Agent 移到回收站")
    }

    private func actionLabel(_ title: String, systemImage: String, height: CGFloat = 40) -> some View {
        Label {
            Text(title)
                .multilineTextAlignment(.center)
        } icon: {
            Image(systemName: systemImage)
        }
        .limeFont(14, weight: .semibold)
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity)
        .frame(minHeight: height)
    }

    private func warningsView(_ warnings: [String]) -> some View {
        VStack(spacing: 8) {
            ForEach(Array(warnings.enumerated()), id: \.offset) { _, warning in
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .limeFont(12)
                        .foregroundStyle(LimeTheme.noticeForeground)
                        .padding(.top, 2)
                    Text(warning)
                        .limeFont(12.5)
                        .foregroundStyle(LimeTheme.noticeForeground)
                        .lineSpacing(2)
                        .fixedSize(horizontal: false, vertical: true)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 10)
                .background(
                    RoundedRectangle(cornerRadius: 14, style: .continuous)
                        .fill(LimeTheme.noticeBackground)
                )
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func syncSuccessView(_ message: String) -> some View {
        HStack(alignment: .center, spacing: 8) {
            Image(systemName: "checkmark.circle.fill")
                .limeFont(14)
                .foregroundStyle(LimeTheme.ok)
            Text(message)
                .limeFont(13.5, weight: .semibold)
                .foregroundStyle(LimeTheme.ok)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(LimeTheme.okBackground)
        )
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func pathField(label: String, paths: [String]) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .limeFont(11.5, weight: .semibold)
                .foregroundStyle(LimeTheme.ink3)
            if paths.isEmpty {
                Text("无")
                    .limeFont(13.5)
                    .foregroundStyle(LimeTheme.ink2)
            } else {
                DetailCodeBlock(text: paths.joined(separator: "\n"))
            }
        }
    }

    @ViewBuilder
    private func schemaField(label: String, schema: JSONValue?) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label)
                .limeFont(11.5, weight: .semibold)
                .foregroundStyle(LimeTheme.ink3)
            if let schema, schema != .null {
                DetailCodeBlock(text: schema.prettyPrinted)
            } else {
                Text("未设置")
                    .limeFont(13.5)
                    .foregroundStyle(LimeTheme.ink2)
            }
        }
    }

    private func kindText(_ config: AgentConfig) -> String {
        let label = config.kindLabel
        return label == config.kind ? config.kind : "\(label)（\(config.kind)）"
    }


}

private struct DetailField: View {
    let label: String
    let value: String
    var monospaced = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .limeFont(11.5, weight: .semibold)
                .foregroundStyle(LimeTheme.ink3)
            Text(value.isEmpty ? "无" : value)
                .limeFont(monospaced ? 13 : 13.5, design: monospaced ? .monospaced : .default)
                .foregroundStyle(value.isEmpty ? LimeTheme.ink2 : LimeTheme.ink)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct DetailCodeBlock: View {
    let text: String

    var body: some View {
        Text(text)
            .limeFont(12.5, design: .monospaced)
            .foregroundStyle(LimeTheme.codeForeground)
            .lineSpacing(3)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
            .padding(12)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(LimeTheme.codeBackground)
            )
    }
}
