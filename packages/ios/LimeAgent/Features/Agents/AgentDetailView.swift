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
        .sheet(isPresented: copySheetBinding) {
            if let config = loadedConfig {
                CopyAgentSheet(
                    model: model,
                    config: config,
                    onSubmit: {
                        home.launch { await model.submitCopy() }
                    }
                )
                .presentationDetents([.medium, .large])
                .presentationDragIndicator(.visible)
            }
        }
        .confirmationDialog(
            "归档 Agent？",
            isPresented: archiveDialogBinding,
            titleVisibility: .visible
        ) {
            Button("归档", role: .destructive) {
                model.closeArchive()
                home.launch { await model.confirmArchive() }
            }
            .accessibilityLabel(model.isArchiving ? "正在归档 Agent" : "确认归档")

            Button("取消", role: .cancel) {
                model.closeArchive()
            }
            .accessibilityLabel("取消归档")
        } message: {
            if let config = loadedConfig {
                Text("“\(config.name)”将被移出 Agents 列表（Agent 目录会移入数据根目录的 .trash/），它的会话与 workspace 文件会保留，之后可从数据目录恢复。")
            }
        }
        .alert(
            "归档失败",
            isPresented: archiveErrorBinding,
            presenting: model.archiveError
        ) { _ in
            Button("重试", role: .destructive) {
                home.launch { await model.confirmArchive() }
            }
            Button("取消", role: .cancel) {
                model.closeArchive()
            }
        } message: { failure in
            Text(
                [failure.message, failure.hint]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty }
                    .joined(separator: "\n")
            )
        }
        .background(InteractivePopGestureEnabler(
            isEnabled: !model.isCopying
                && !model.isArchiving
                && !model.isCopySheetPresented
                && !model.isArchiveDialogPresented
                && model.archiveError == nil
        ))
        .task(id: home.agentDetailRefreshToken) { await model.load() }
    }

    private var loadedConfig: AgentConfig? {
        if case .loaded(let detail) = model.state {
            return detail.config
        }
        return nil
    }

    private var copySheetBinding: Binding<Bool> {
        Binding(
            get: { model.isCopySheetPresented },
            set: { presented in
                if !presented {
                    model.closeCopy()
                }
            }
        )
    }

    private var archiveDialogBinding: Binding<Bool> {
        Binding(
            get: { model.isArchiveDialogPresented },
            set: { presented in
                if !presented, !model.isArchiving {
                    model.closeArchive()
                }
            }
        )
    }

    private var archiveErrorBinding: Binding<Bool> {
        Binding(
            get: { model.archiveError != nil },
            set: { _ in }
        )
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
        ProgressView("正在加载 Agent 详情…")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载 Agent 详情", systemImage: "exclamationmark.triangle")
        } description: {
            Text(
                [failure.message, failure.hint]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty }
                    .joined(separator: "\n")
            )
        } actions: {
            Button("重试") {
                home.launch { await model.load() }
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)

            Button("返回列表") {
                dismiss()
            }
            .buttonStyle(.glass)
            .tint(LimeTheme.ink)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func detailView(_ detail: AgentDetail) -> some View {
        let config = detail.config
        return Form {
            Section {
                headerView(config)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
            }

            Section {
                actionsCard(config)
                    .listRowBackground(Color.clear)
                    .listRowInsets(EdgeInsets(top: 0, leading: 0, bottom: 0, trailing: 0))
            }

            if let message = model.syncSuccessMessage {
                Section {
                    Label {
                        Text(message)
                    } icon: {
                        Image(systemName: "checkmark.circle.fill")
                    }
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(LimeTheme.ok)
                    .accessibilityLabel(message)
                }
            }

            if let failure = model.syncError {
                Section {
                    errorRow(failure)
                }
            }

            if !detail.warnings.isEmpty {
                Section {
                    ForEach(Array(detail.warnings.enumerated()), id: \.offset) { _, warning in
                        warningRow(warning)
                    }
                }
            }

            Section("基础信息") {
                LimeMetadataField(label: "id", value: config.id, monospaced: true)
                LimeMetadataField(label: "名称", value: config.name)
                LimeMetadataField(label: "描述", value: config.description)
                LimeMetadataField(label: "模型", value: config.model, monospaced: true)
                LimeMetadataField(label: "思考强度", value: config.thinking, monospaced: true)
                LimeMetadataField(label: "类型", value: kindText(config))
                LimeMetadataField(label: "运行方式", value: config.runtime, monospaced: true)
            }

            Section("提示词") {
                if config.prompt.isEmpty {
                    Text("无")
                        .foregroundStyle(.secondary)
                } else {
                    Text(config.prompt)
                        .font(.system(.subheadline, design: .monospaced))
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
                LimeMetadataField(label: "Prompt 模式", value: config.promptMode, monospaced: true)
            }

            Section("工具") {
                if config.tools.isEmpty {
                    Text("无")
                        .foregroundStyle(.secondary)
                } else {
                    ForEach(Array(config.tools.enumerated()), id: \.offset) { _, tool in
                        Text(tool)
                            .font(.system(.subheadline, design: .monospaced))
                            .fixedSize(horizontal: false, vertical: true)
                            .textSelection(.enabled)
                    }
                }
            }

            pathSection(title: "扩展路径", paths: config.extensions)
            pathSection(title: "技能路径", paths: config.skills)

            Section("输入 Schema") {
                schemaRow(config.inputSchema)
            }

            Section("输出 Schema") {
                schemaRow(config.outputSchema)
            }

            if detail.hasUnknownFields {
                Section("未知配置字段") {
                    Text(detail.unknownFieldsJSON)
                        .font(.system(.footnote, design: .monospaced))
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                    Text("这些字段页面不认识，保存时会原样保留。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .scrollContentBackground(.hidden)
    }

    private func headerView(_ config: AgentConfig) -> some View {
        VStack(spacing: 0) {
            AgentAvatarView(agentId: config.id, icon: config.icon, size: 64)
                .accessibilityHidden(true)

            Text(config.name)
                .font(.title.bold())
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
                    .font(.subheadline)
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                    .padding(.top, 8)
            }
        }
        .frame(maxWidth: .infinity)
        .padding(.top, 6)
        .padding(.horizontal, 8)
        .padding(.bottom, 8)
    }

    private func metaId(_ config: AgentConfig) -> some View {
        Text(config.id)
            .font(.system(.footnote, design: .monospaced))
            .foregroundStyle(LimeTheme.ink2)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .textSelection(.enabled)
    }

    private func modelChip(_ config: AgentConfig) -> some View {
        Text(config.model)
            .font(.caption.weight(.semibold))
            .foregroundStyle(LimeTheme.ink2)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 9)
            .padding(.vertical, 4)
            .frame(minHeight: 24)
            .background(
                RoundedRectangle(cornerRadius: LimeRadius.chip, style: .continuous)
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
        .font(.body.weight(.semibold))
        .padding(.vertical, 8)
        .frame(maxWidth: .infinity)
        .frame(minHeight: height)
    }

    private func errorRow(_ failure: LoadFailure) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(failure.message)
                .font(.subheadline)
                .foregroundStyle(LimeTheme.danger)
                .fixedSize(horizontal: false, vertical: true)
            if let hint = failure.hint, !hint.isEmpty {
                Text(hint)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func warningRow(_ warning: String) -> some View {
        Label {
            Text(warning)
                .font(.subheadline)
                .foregroundStyle(LimeTheme.noticeForeground)
                .fixedSize(horizontal: false, vertical: true)
        } icon: {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(LimeTheme.noticeForeground)
        }
        .accessibilityElement(children: .combine)
    }

    private func pathSection(title: String, paths: [String]) -> some View {
        Section(title) {
            if paths.isEmpty {
                Text("无")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(Array(paths.enumerated()), id: \.offset) { _, path in
                    Text(path)
                        .font(.system(.subheadline, design: .monospaced))
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
            }
        }
    }

    @ViewBuilder
    private func schemaRow(_ schema: JSONValue?) -> some View {
        if let schema, schema != .null {
            Text(schema.prettyPrinted)
                .font(.system(.subheadline, design: .monospaced))
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        } else {
            Text("未设置")
                .foregroundStyle(.secondary)
        }
    }

    private func kindText(_ config: AgentConfig) -> String {
        let label = config.kindLabel
        return label == config.kind ? config.kind : "\(label)（\(config.kind)）"
    }
}
