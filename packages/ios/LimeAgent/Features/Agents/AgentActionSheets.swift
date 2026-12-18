import SwiftUI

struct CopyAgentDialogView: View {
    let model: AgentDetailModel
    let config: AgentConfig
    let onSubmit: () -> Void

    private var targetIdBinding: Binding<String> {
        Binding(
            get: { model.copyTargetId },
            set: { model.setCopyTargetId($0) }
        )
    }

    private var nameBinding: Binding<String> {
        Binding(
            get: { model.copyName },
            set: { model.setCopyName($0) }
        )
    }

    var body: some View {
        NavigationStack {
            ZStack {
                LimeAmbientBackground()
                VStack(spacing: 0) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            Text("把 \(config.name)（\(config.id)）的配置和扩展、技能资源复制为新的 Agent，不复制会话、日志和运行产物。")
                                .font(.system(size: 13.5))
                                .foregroundStyle(LimeTheme.ink2)
                                .lineSpacing(3)
                                .fixedSize(horizontal: false, vertical: true)

                            targetIdField
                            copyNameField

                            if let failure = model.copyError {
                                AgentActionErrorView(failure: failure)
                            }
                        }
                        .padding(16)
                    }

                    actionBar
                }
            }
            .navigationTitle("复制 Agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        model.closeCopy()
                    } label: {
                        Image(systemName: "xmark")
                    }
                    .accessibilityLabel("关闭")
                    .disabled(model.isCopying)
                }
            }
        }
        .interactiveDismissDisabled(model.isCopying)
        .presentationDragIndicator(.visible)
    }

    private var targetIdField: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("目标 id")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(LimeTheme.ink2)

            TextField("例如 writer-copy", text: targetIdBinding)
                .font(.system(size: 14, design: .monospaced))
                .foregroundStyle(LimeTheme.ink)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(model.isCopying)
                .padding(.horizontal, 12)
                .frame(height: 44)
                .background(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(LimeTheme.fieldBackground)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(
                            model.copyFieldError == nil ? LimeTheme.line : LimeTheme.danger,
                            lineWidth: 1
                        )
                )
                .accessibilityLabel("目标 id")

            if let error = model.copyFieldError {
                Text(error)
                    .font(.system(size: 12))
                    .foregroundStyle(LimeTheme.danger)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text("小写字母、数字和连字符，不能与现有 Agent 重复。")
                    .font(.system(size: 12))
                    .foregroundStyle(LimeTheme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .limeGlassCard(cornerRadius: 20)
    }

    private var copyNameField: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("副本名称")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(LimeTheme.ink2)

            TextField("\(config.name) 副本", text: nameBinding)
                .font(.system(size: 14))
                .foregroundStyle(LimeTheme.ink)
                .disabled(model.isCopying)
                .padding(.horizontal, 12)
                .frame(height: 44)
                .background(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(LimeTheme.fieldBackground)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(LimeTheme.line, lineWidth: 1)
                )
                .accessibilityLabel("副本名称")

            Text("可选，留空使用“\(config.name) 副本”。")
                .font(.system(size: 12))
                .foregroundStyle(LimeTheme.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .limeGlassCard(cornerRadius: 20)
    }

    private var actionBar: some View {
        HStack(spacing: 12) {
            Button {
                model.closeCopy()
            } label: {
                Text("取消")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 44)
            }
            .buttonStyle(.glass)
            .tint(LimeTheme.ink)
            .disabled(model.isCopying)

            Button {
                onSubmit()
            } label: {
                Text(model.isCopying ? "正在复制…" : "复制")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 44)
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .disabled(model.isCopying)
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, 12)
    }
}

struct ArchiveAgentDialogView: View {
    let model: AgentDetailModel
    let config: AgentConfig
    let onConfirm: () -> Void

    var body: some View {
        NavigationStack {
            ZStack {
                LimeAmbientBackground()
                VStack(spacing: 0) {
                    ScrollView {
                        VStack(alignment: .leading, spacing: 16) {
                            Text("确定要归档 \(config.name)（\(config.id)）吗？")
                                .font(.system(size: 15, weight: .semibold))
                                .foregroundStyle(LimeTheme.ink)
                                .fixedSize(horizontal: false, vertical: true)

                            HStack(alignment: .top, spacing: 10) {
                                Image(systemName: "exclamationmark.triangle.fill")
                                    .font(.system(size: 13))
                                    .foregroundStyle(LimeTheme.noticeForeground)
                                    .padding(.top, 1)
                                Text("归档后，Agent 目录会移入数据根目录的 .trash/，当前无恢复入口。工作产物与会话会保留，可从数据目录恢复。")
                                    .font(.system(size: 13))
                                    .foregroundStyle(LimeTheme.noticeForeground)
                                    .lineSpacing(3)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                            .padding(14)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(
                                RoundedRectangle(cornerRadius: 18, style: .continuous)
                                    .fill(LimeTheme.noticeBackground)
                            )
                            .accessibilityElement(children: .combine)

                            if let failure = model.archiveError {
                                AgentActionErrorView(failure: failure)
                            }
                        }
                        .padding(16)
                    }

                    actionBar
                }
            }
            .navigationTitle("归档 Agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button {
                        model.closeArchive()
                    } label: {
                        Image(systemName: "xmark")
                    }
                    .accessibilityLabel("关闭")
                    .disabled(model.isArchiving)
                }
            }
        }
        .interactiveDismissDisabled(model.isArchiving)
        .presentationDragIndicator(.visible)
    }

    private var actionBar: some View {
        HStack(spacing: 12) {
            Button {
                model.closeArchive()
            } label: {
                Text("取消")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 44)
            }
            .buttonStyle(.glass)
            .tint(LimeTheme.ink)
            .disabled(model.isArchiving)

            Button {
                onConfirm()
            } label: {
                Text(model.isArchiving ? "正在归档…" : "归档")
                    .font(.system(size: 15, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 44)
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.danger)
            .disabled(model.isArchiving)
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, 12)
    }
}

struct AgentActionErrorView: View {
    let failure: LoadFailure

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 14))
                .foregroundStyle(LimeTheme.danger)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 2) {
                Text(failure.message)
                    .font(.system(size: 13.5))
                    .foregroundStyle(LimeTheme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                if let hint = failure.hint, !hint.isEmpty {
                    Text(hint)
                        .font(.system(size: 12))
                        .foregroundStyle(LimeTheme.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(LimeTheme.fieldBackground)
        )
        .accessibilityElement(children: .combine)
    }
}
