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
        DialogScaffold(
            isBusy: model.isCopying,
            onDismiss: model.closeCopy
        ) {
            VStack(alignment: .leading, spacing: 12) {
                Text("复制 Agent")
                    .limeFont(17, weight: .bold)
                    .foregroundStyle(LimeTheme.ink)
                    .frame(maxWidth: .infinity)
                    .multilineTextAlignment(.center)

                Text("把 \(config.name)（\(config.id)）的配置和扩展、技能资源复制为新的 Agent，不复制会话、日志和运行产物。")
                    .limeFont(12.5)
                    .foregroundStyle(LimeTheme.ink2)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)

                targetIdField
                copyNameField

                if let failure = model.copyError {
                    AgentActionErrorView(failure: failure)
                }
            }
            .padding(.horizontal, 18)
            .padding(.top, 20)
            .padding(.bottom, 6)

            DialogActions {
                DialogActionButton(
                    title: "取消",
                    label: "取消复制",
                    height: 48
                ) {
                    model.closeCopy()
                }
                .disabled(model.isCopying)

                DialogActionButton(
                    title: model.isCopying ? "正在复制…" : "复制",
                    label: model.isCopying ? "正在复制 Agent" : "确认复制",
                    isEmphasized: true,
                    height: 48
                ) {
                    onSubmit()
                }
                .disabled(model.isCopying)
            }
        }
    }

    private var targetIdField: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("目标 id")
                .limeFont(12, weight: .semibold)
                .foregroundStyle(LimeTheme.ink2)

            TextField("例如 writer-copy", text: targetIdBinding)
                .limeFont(14, design: .monospaced)
                .foregroundStyle(LimeTheme.ink)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .disabled(model.isCopying)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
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
                    .limeFont(12)
                    .foregroundStyle(LimeTheme.danger)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text("小写字母、数字和连字符，不能与现有 Agent 重复。")
                    .limeFont(12)
                    .foregroundStyle(LimeTheme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private var copyNameField: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text("副本名称")
                .limeFont(12, weight: .semibold)
                .foregroundStyle(LimeTheme.ink2)

            TextField("\(config.name) 副本", text: nameBinding)
                .limeFont(14)
                .foregroundStyle(LimeTheme.ink)
                .disabled(model.isCopying)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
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
                .limeFont(12)
                .foregroundStyle(LimeTheme.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}

struct ArchiveAgentDialogView: View {
    let model: AgentDetailModel
    let config: AgentConfig
    let onConfirm: () -> Void

    var body: some View {
        DialogScaffold(
            isBusy: model.isArchiving,
            onDismiss: model.closeArchive
        ) {
            VStack(spacing: 8) {
                Text("归档 Agent？")
                    .limeFont(17, weight: .bold)
                    .foregroundStyle(LimeTheme.ink)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)

                Text("“\(config.name)”将被移出 Agents 列表（Agent 目录会移入数据根目录的 .trash/），它的会话与 workspace 文件会保留，之后可从数据目录恢复。")
                    .limeFont(13)
                    .foregroundStyle(LimeTheme.ink2)
                    .lineSpacing(3)
                    .multilineTextAlignment(.center)
                    .fixedSize(horizontal: false, vertical: true)

                if let failure = model.archiveError {
                    VStack(spacing: 2) {
                        Text(failure.message)
                            .limeFont(12)
                            .foregroundStyle(LimeTheme.danger)
                        if let hint = failure.hint, !hint.isEmpty {
                            Text(hint)
                                .limeFont(11.5)
                                .foregroundStyle(LimeTheme.ink2)
                        }
                    }
                    .multilineTextAlignment(.center)
                    .lineSpacing(2)
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.top, 2)
                    .accessibilityElement(children: .combine)
                }
            }
            .padding(.horizontal, 20)
            .padding(.top, 22)
            .padding(.bottom, 18)

            DialogActions {
                DialogActionButton(
                    title: "取消",
                    label: "取消归档",
                    height: 48
                ) {
                    model.closeArchive()
                }
                .disabled(model.isArchiving)

                DialogActionButton(
                    title: model.isArchiving ? "正在归档…" : "归档",
                    label: model.isArchiving ? "正在归档 Agent" : "确认归档",
                    tint: LimeTheme.danger,
                    height: 48
                ) {
                    onConfirm()
                }
                .disabled(model.isArchiving)
            }
        }
    }
}

private struct DialogScaffold<Content: View>: View {
    let isBusy: Bool
    let onDismiss: () -> Void
    @ViewBuilder let content: () -> Content

    var body: some View {
        GeometryReader { proxy in
            ZStack {
                Color.black.opacity(0.32)
                    .ignoresSafeArea()
                    .onTapGesture {
                        guard !isBusy else { return }
                        onDismiss()
                    }
                    .accessibilityHidden(true)

                ScrollView {
                    VStack(spacing: 0) {
                        content()
                    }
                    .frame(maxWidth: 320)
                        .background {
                            ZStack {
                                RoundedRectangle(cornerRadius: 30, style: .continuous)
                                    .fill(.ultraThinMaterial)
                                RoundedRectangle(cornerRadius: 30, style: .continuous)
                                    .fill(LimeTheme.glassStrong)
                            }
                        }
                        .clipShape(RoundedRectangle(cornerRadius: 30, style: .continuous))
                        .overlay(
                            RoundedRectangle(cornerRadius: 30, style: .continuous)
                                .stroke(LimeTheme.glassEdge, lineWidth: 1)
                        )
                        .shadow(color: .black.opacity(0.28), radius: 34, x: 0, y: 24)
                        .padding(.horizontal, 24)
                        .padding(.vertical, 16)
                        .frame(maxWidth: .infinity, minHeight: proxy.size.height)
                        .accessibilityElement(children: .contain)
                        .accessibilityAddTraits(.isModal)
                }
                .scrollBounceBehavior(.basedOnSize)
                .scrollDismissesKeyboard(.interactively)
            }
        }
        .transition(.opacity)
    }
}

private struct DialogActions<Content: View>: View {
    @ViewBuilder let content: () -> Content

    var body: some View {
        VStack(spacing: 0) {
            Divider()
                .overlay(LimeTheme.line)
            content()
        }
    }
}

private struct DialogActionButton: View {
    let title: String
    let label: String
    var tint: Color = LimeTheme.ink
    var isEmphasized = false
    let height: CGFloat
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title)
                .limeFont(16, weight: isEmphasized ? .bold : .medium)
                .foregroundStyle(tint)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity)
                .frame(minHeight: height)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
        .overlay(alignment: .top) {
            Divider()
                .overlay(LimeTheme.line)
        }
    }
}

struct AgentActionErrorView: View {
    let failure: LoadFailure

    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: "exclamationmark.triangle.fill")
                .limeFont(14)
                .foregroundStyle(LimeTheme.danger)
                .padding(.top, 1)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(failure.message)
                    .limeFont(13.5)
                    .foregroundStyle(LimeTheme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                if let hint = failure.hint, !hint.isEmpty {
                    Text(hint)
                        .limeFont(12)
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
