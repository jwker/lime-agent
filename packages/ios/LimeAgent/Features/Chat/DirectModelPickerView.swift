import SwiftUI

struct DirectModelControl: View {
    @Bindable var model: ChatModel
    @State private var isPickerPresented = false

    private var isTriggerDisabled: Bool {
        model.isSavingModel || (model.sessionId == nil && model.isRunning)
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Button {
                isPickerPresented = true
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "cpu")
                        .limeFont(12, weight: .medium)
                        .foregroundStyle(LimeTheme.ink2)
                        .accessibilityHidden(true)

                    Text("模型")
                        .limeFont(12, weight: .medium)
                        .foregroundStyle(LimeTheme.ink2)

                    Text(model.currentModel ?? "选择模型")
                        .font(.system(.subheadline, design: .monospaced).weight(.medium))
                        .foregroundStyle(LimeTheme.ink)
                        .lineLimit(1)
                        .truncationMode(.middle)

                    Spacer(minLength: 4)

                    if model.isSavingModel {
                        ProgressView()
                            .controlSize(.small)
                    } else {
                        Image(systemName: "chevron.up.chevron.down")
                            .limeFont(11, weight: .semibold)
                            .foregroundStyle(LimeTheme.ink3)
                            .accessibilityHidden(true)
                    }
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .glassEffect(.regular.interactive(), in: Capsule())
            .disabled(isTriggerDisabled)
            .opacity(isTriggerDisabled ? 0.55 : 1)
            .accessibilityLabel(
                model.currentModel.map { "当前模型：\($0)，点击选择模型" } ?? "选择模型"
            )
            .accessibilityHint("打开可搜索的模型列表")
            .accessibilityIdentifier("direct-model-picker-trigger")

            if let status = model.modelStatusMessage {
                Text(status)
                    .limeFont(12)
                    .foregroundStyle(
                        model.currentModel == nil || model.modelAvailable == false
                            ? LimeTheme.ink2
                            : LimeTheme.ink3
                    )
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityLabel(status)
                    .accessibilityIdentifier("direct-model-status")
            }

            if case .failed(let failure) = model.defaultsState,
               model.currentModel == nil {
                HStack(alignment: .firstTextBaseline, spacing: 8) {
                    if let hint = failure.hint, !hint.isEmpty {
                        Text(hint)
                            .limeFont(12)
                            .foregroundStyle(LimeTheme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    Spacer(minLength: 0)
                    Button("重试") {
                        model.retryModelDefaults()
                    }
                    .buttonStyle(.glass)
                    .limeFont(12, weight: .semibold)
                    .accessibilityLabel("重试加载默认模型")
                }
            }

            if let failure = model.modelActionError {
                VStack(alignment: .leading, spacing: 3) {
                    Text(failure.message)
                        .limeFont(12, weight: .medium)
                        .foregroundStyle(LimeTheme.danger)
                    if let hint = failure.hint, !hint.isEmpty {
                        Text(hint)
                            .limeFont(12)
                            .foregroundStyle(LimeTheme.ink2)
                    }
                }
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityElement(children: .combine)
                .accessibilityLabel("更新会话模型失败：\(failure.displayText)")
                .accessibilityIdentifier("direct-model-action-error")
            }
        }
        .sheet(isPresented: $isPickerPresented) {
            DirectModelPickerSheet(model: model)
        }
    }
}

private struct DirectModelPickerSheet: View {
    @Bindable var model: ChatModel
    @Environment(\.dismiss) private var dismiss

    private var isSearching: Bool {
        !model.modelSearchQuery.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        NavigationStack {
            ZStack {
                LimeAmbientBackground()
                VStack(spacing: 0) {
                    if let failure = model.modelActionError {
                        actionErrorBanner(failure)
                    }
                    content
                }
            }
            .navigationTitle("选择模型")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") {
                        dismiss()
                    }
                    .accessibilityLabel("完成选择模型")
                }
            }
            .searchable(
                text: $model.modelSearchQuery,
                placement: .navigationBarDrawer(displayMode: .always),
                prompt: "搜索模型或 Provider"
            )
            .task { await model.loadModels() }
        }
    }

    private func actionErrorBanner(_ failure: LoadFailure) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .foregroundStyle(LimeTheme.danger)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text("更新会话模型失败：\(failure.message)")
                    .limeFont(13, weight: .medium)
                    .foregroundStyle(LimeTheme.ink)
                if let hint = failure.hint, !hint.isEmpty {
                    Text(hint)
                        .limeFont(12)
                        .foregroundStyle(LimeTheme.ink2)
                }
            }
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(.thinMaterial)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("更新会话模型失败：\(failure.displayText)")
        .accessibilityIdentifier("direct-model-sheet-error")
    }

    @ViewBuilder
    private var content: some View {
        if model.modelListState == .idle || model.modelListState == .loading {
            ModelPickerLoadingView()
        } else if let failure = model.modelListError {
            ModelPickerFailureView(
                failure: failure,
                retryAccessibilityLabel: "重试加载模型列表"
            ) {
                Task { await model.loadModels() }
            }
        } else if model.modelOptions.isEmpty {
            ModelPickerEmptyView(
                title: "没有可用模型",
                systemImage: "cpu",
                description: "当前没有可用模型，请手动选择模型或稍后重试。",
                actionTitle: "重新加载",
                actionAccessibilityLabel: "重新加载模型列表",
                onAction: {
                    Task { await model.loadModels() }
                }
            )
        } else if model.filteredModelOptions.isEmpty {
            ModelPickerEmptyView(
                title: "没有匹配的模型",
                systemImage: "magnifyingglass",
                description: "换个关键词试试。"
            )
        } else {
            ModelPickerList(
                options: model.filteredModelOptions,
                selectedModelId: model.currentModel,
                isBusy: model.isSavingModel,
                showsSelectionProgress: true,
                showsProvider: true,
                isSearching: isSearching,
                accessibilityHint: "选择此模型",
                onSelect: { option in
                    Task {
                        let updated = await model.selectModel(option.id)
                        if updated {
                            dismiss()
                        }
                    }
                }
            )
        }
    }
}
