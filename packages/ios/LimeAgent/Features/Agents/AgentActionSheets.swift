import SwiftUI

struct CopyAgentSheet: View {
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
                Form {
                Section {
                    Text("把 \(config.name)（\(config.id)）的配置和扩展、技能资源复制为新的 Agent，不复制会话、日志和运行产物。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }

                Section {
                    LabeledContent("目标 id") {
                        TextField("例如 writer-copy", text: targetIdBinding)
                            .font(.system(.body, design: .monospaced))
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .multilineTextAlignment(.trailing)
                            .disabled(model.isCopying)
                            .accessibilityLabel("目标 id")
                    }
                } footer: {
                    if let error = model.copyFieldError {
                        Text(error)
                            .foregroundStyle(LimeTheme.danger)
                            .fixedSize(horizontal: false, vertical: true)
                    } else {
                        Text("小写字母、数字和连字符，不能与现有 Agent 重复。")
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }

                Section {
                    LabeledContent("副本名称") {
                        TextField("\(config.name) 副本", text: nameBinding)
                            .multilineTextAlignment(.trailing)
                            .disabled(model.isCopying)
                            .accessibilityLabel("副本名称")
                    }
                } footer: {
                    Text("可选，留空使用“\(config.name) 副本”。")
                        .fixedSize(horizontal: false, vertical: true)
                }

                if let failure = model.copyError {
                    Section {
                        VStack(alignment: .leading, spacing: 4) {
                            Label {
                                Text(failure.message)
                                    .fixedSize(horizontal: false, vertical: true)
                            } icon: {
                                Image(systemName: "exclamationmark.triangle.fill")
                            }
                            .font(.subheadline)
                            .foregroundStyle(LimeTheme.danger)

                            if let hint = failure.hint, !hint.isEmpty {
                                Text(hint)
                                    .font(.footnote)
                                    .foregroundStyle(.secondary)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .accessibilityElement(children: .combine)
                    }
                }
            }
                .scrollContentBackground(.hidden)
                .scrollDismissesKeyboard(.interactively)
            }
            .navigationTitle("复制 Agent")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("取消") {
                        model.closeCopy()
                    }
                    .disabled(model.isCopying)
                    .accessibilityLabel("取消复制")
                }
                ToolbarItem(placement: .confirmationAction) {
                    Button(model.isCopying ? "正在复制…" : "复制") {
                        onSubmit()
                    }
                    .disabled(model.isCopying)
                    .accessibilityLabel(model.isCopying ? "正在复制 Agent" : "确认复制")
                }
            }
        }
        .interactiveDismissDisabled(model.isCopying)
    }
}
