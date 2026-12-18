import SwiftUI

struct AgentDetailView: View {
    let agentName: String
    let home: HomeModel

    @State private var model: AgentDetailModel
    @Environment(\.dismiss) private var dismiss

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
        .navigationTitle(agentName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                if case .loaded(let detail) = model.state {
                    Button("编辑") {
                        home.openAgentEdit(agentId: detail.config.id)
                    }
                    .disabled(model.isSyncing || model.isCopying || model.isArchiving)
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) {
            startSessionBar
        }
        .sheet(isPresented: copySheetBinding) {
            if case .loaded(let detail) = model.state {
                CopyAgentDialogView(
                    model: model,
                    config: detail.config,
                    onSubmit: {
                        home.launch { await model.submitCopy() }
                    }
                )
            }
        }
        .sheet(isPresented: archiveSheetBinding) {
            if case .loaded(let detail) = model.state {
                ArchiveAgentDialogView(
                    model: model,
                    config: detail.config,
                    onConfirm: {
                        home.launch { await model.confirmArchive() }
                    }
                )
            }
        }
        .task(id: home.agentDetailRefreshToken) { await model.load() }
    }

    private var copySheetBinding: Binding<Bool> {
        Binding(
            get: { model.isCopySheetPresented },
            set: { isPresented in
                if !isPresented {
                    model.closeCopy()
                }
            }
        )
    }

    private var archiveSheetBinding: Binding<Bool> {
        Binding(
            get: { model.isArchiveDialogPresented },
            set: { isPresented in
                if !isPresented {
                    model.closeArchive()
                }
            }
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
        VStack(spacing: 10) {
            ProgressView()
            Text("正在加载 Agent 详情…")
                .font(.system(size: 13))
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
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
                                .font(.system(size: 11.5, weight: .semibold))
                                .foregroundStyle(LimeTheme.ink3)
                            if config.prompt.isEmpty {
                                Text("无")
                                    .font(.system(size: 13.5))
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
                            .font(.system(size: 13.5))
                            .foregroundStyle(LimeTheme.ink2)
                    } else {
                        VStack(alignment: .leading, spacing: 6) {
                            ForEach(Array(config.tools.enumerated()), id: \.offset) { _, tool in
                                Text(tool)
                                    .font(.system(size: 12.5, design: .monospaced))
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
                                .font(.system(size: 12))
                                .foregroundStyle(LimeTheme.ink2)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                }
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
    }

    private func headerView(_ config: AgentConfig) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .top, spacing: 14) {
                AgentAvatarView(agentId: config.id, size: 64)

                VStack(alignment: .leading, spacing: 6) {
                    Text(config.name)
                        .font(.system(size: 21, weight: .bold))
                        .foregroundStyle(LimeTheme.ink)
                        .fixedSize(horizontal: false, vertical: true)

                    Text(config.id)
                        .font(.system(size: 12, design: .monospaced))
                        .foregroundStyle(LimeTheme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)

                    Text(config.model)
                        .font(.system(size: 11.5, weight: .semibold))
                        .foregroundStyle(LimeTheme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, 9)
                        .frame(minHeight: 24)
                        .background(
                            RoundedRectangle(cornerRadius: 8, style: .continuous)
                                .fill(LimeTheme.chipBackground)
                        )
                }

                Spacer(minLength: 0)
            }

            if !config.description.isEmpty {
                Text(config.description)
                    .font(.system(size: 13.5))
                    .foregroundStyle(LimeTheme.ink2)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .limeGlassCard(cornerRadius: 24)
    }

    private func actionsCard(_ config: AgentConfig) -> some View {
        VStack(spacing: 10) {
            HStack(spacing: 10) {
                Button {
                    home.launch { await model.sync() }
                } label: {
                    actionLabel(
                        model.isSyncing ? "同步中…" : "同步",
                        systemImage: "arrow.triangle.2.circlepath"
                    )
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .disabled(model.isSyncing)

                Button {
                    home.openAgentFiles(agentId: config.id, agentName: config.name)
                } label: {
                    actionLabel("文件", systemImage: "folder")
                }
                .buttonStyle(.glass)
                .tint(LimeTheme.ink)
            }

            HStack(spacing: 10) {
                Button {
                    model.openCopy()
                } label: {
                    actionLabel("复制", systemImage: "doc.on.doc")
                }
                .buttonStyle(.glass)
                .tint(LimeTheme.ink)
                .disabled(model.isCopying || model.isArchiving)

                Button {
                    model.openArchive()
                } label: {
                    actionLabel("归档", systemImage: "archivebox")
                }
                .buttonStyle(.glass)
                .tint(LimeTheme.danger)
                .disabled(model.isCopying || model.isArchiving)
            }
        }
        .accessibilityElement(children: .contain)
    }

    private func actionLabel(_ title: String, systemImage: String) -> some View {
        Label(title, systemImage: systemImage)
            .font(.system(size: 14, weight: .semibold))
            .frame(maxWidth: .infinity)
            .frame(height: 40)
    }

    private func warningsView(_ warnings: [String]) -> some View {
        VStack(spacing: 8) {
            ForEach(Array(warnings.enumerated()), id: \.offset) { _, warning in
                HStack(alignment: .top, spacing: 8) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .font(.system(size: 12))
                        .foregroundStyle(LimeTheme.noticeForeground)
                        .padding(.top, 2)
                    Text(warning)
                        .font(.system(size: 12.5))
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
                .font(.system(size: 14))
                .foregroundStyle(LimeTheme.ok)
            Text(message)
                .font(.system(size: 13.5, weight: .semibold))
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
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(LimeTheme.ink3)
            if paths.isEmpty {
                Text("无")
                    .font(.system(size: 13.5))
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
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(LimeTheme.ink3)
            if let schema, schema != .null {
                DetailCodeBlock(text: schema.prettyPrinted)
            } else {
                Text("未设置")
                    .font(.system(size: 13.5))
                    .foregroundStyle(LimeTheme.ink2)
            }
        }
    }

    private func kindText(_ config: AgentConfig) -> String {
        let label = config.kindLabel
        return label == config.kind ? config.kind : "\(label)（\(config.kind)）"
    }

    @ViewBuilder
    private var startSessionBar: some View {
        if case .loaded(let detail) = model.state {
            Button {
                home.startSession(agentId: detail.config.id, agentName: detail.config.name)
            } label: {
                Text("开始会话")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 46)
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 8)
        }
    }
}

private struct DetailField: View {
    let label: String
    let value: String
    var monospaced = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(LimeTheme.ink3)
            Text(value.isEmpty ? "无" : value)
                .font(
                    monospaced
                        ? .system(size: 13, design: .monospaced)
                        : .system(size: 13.5)
                )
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
            .font(.system(size: 12.5, design: .monospaced))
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
