import SwiftUI

struct ModelOptionGroup: Identifiable {
    let provider: String
    let models: [ModelOption]

    var id: String { provider }
}

struct ModelPickerLoadingView: View {
    var body: some View {
        ProgressView("正在加载模型列表…")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .accessibilityLabel("正在加载模型列表")
    }
}

struct ModelPickerFailureView: View {
    let failure: LoadFailure
    var retryAccessibilityLabel = "重试"
    let onRetry: () -> Void

    var body: some View {
        ContentUnavailableView {
            Label("无法加载模型列表", systemImage: "exclamationmark.triangle")
        } description: {
            Text(
                [failure.message, failure.hint]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty }
                    .joined(separator: "\n")
            )
        } actions: {
            Button("重试") {
                onRetry()
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .accessibilityLabel(retryAccessibilityLabel)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct ModelPickerEmptyView: View {
    let title: String
    let systemImage: String
    let description: String
    var actionTitle: String? = nil
    var actionAccessibilityLabel: String? = nil
    var onAction: (() -> Void)? = nil

    var body: some View {
        ContentUnavailableView {
            Label(title, systemImage: systemImage)
        } description: {
            Text(description)
        } actions: {
            if let actionTitle, let onAction {
                Button(actionTitle) {
                    onAction()
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .accessibilityLabel(actionAccessibilityLabel ?? actionTitle)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }
}

struct ModelPickerList: View {
    let options: [ModelOption]
    let selectedModelId: String?
    let isBusy: Bool
    let showsSelectionProgress: Bool
    let showsProvider: Bool
    let isSearching: Bool
    var accessibilityHint = ""
    let onSelect: (ModelOption) -> Void

    private var groups: [ModelOptionGroup] {
        var order: [String] = []
        var buckets: [String: [ModelOption]] = [:]
        for option in options {
            if buckets[option.provider] == nil {
                order.append(option.provider)
            }
            buckets[option.provider, default: []].append(option)
        }
        return order.map { ModelOptionGroup(provider: $0, models: buckets[$0] ?? []) }
    }

    var body: some View {
        Form {
            ForEach(groups) { group in
                Section {
                    ForEach(group.models) { option in
                        ModelPickerOptionButton(
                            option: option,
                            isSelected: selectedModelId == option.id,
                            isBusy: isBusy,
                            showsProgress: showsSelectionProgress
                                && isBusy
                                && selectedModelId == option.id,
                            showsProvider: showsProvider,
                            isSearching: isSearching,
                            accessibilityHint: accessibilityHint,
                            onSelect: { onSelect(option) }
                        )
                    }
                } header: {
                    HStack {
                        Text(group.provider)
                        Spacer()
                        Text("\(group.models.count)")
                            .foregroundStyle(LimeTheme.ink3)
                    }
                }
            }
        }
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.interactively)
    }
}

private struct ModelPickerOptionButton: View {
    let option: ModelOption
    let isSelected: Bool
    let isBusy: Bool
    let showsProgress: Bool
    let showsProvider: Bool
    let isSearching: Bool
    let accessibilityHint: String
    let onSelect: () -> Void

    var body: some View {
        Button(action: onSelect) {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(option.model)
                        .font(.system(.body, design: .monospaced).weight(.medium))
                        .foregroundStyle(LimeTheme.ink)
                        .multilineTextAlignment(.leading)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    if showsProvider {
                        Text(option.provider)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }
                    Text("上下文 \(option.context) · 最大输出 \(option.maxOut)")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    if option.supportsThinking || option.supportsImages {
                        HStack(spacing: 6) {
                            if option.supportsThinking {
                                capabilityBadge("思考", systemImage: "brain")
                            }
                            if option.supportsImages {
                                capabilityBadge("图像", systemImage: "photo")
                            }
                        }
                    }
                }
                Spacer(minLength: 8)
                if showsProgress {
                    ProgressView()
                        .controlSize(.small)
                } else if isSelected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.title3)
                        .foregroundStyle(LimeTheme.accent)
                        .accessibilityHidden(true)
                }
            }
            .padding(.vertical, 2)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(isBusy)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityLabel)
        .accessibilityHint(accessibilityHint)
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private func capabilityBadge(_ title: String, systemImage: String) -> some View {
        Label(title, systemImage: systemImage)
            .font(.caption2.weight(.medium))
            .foregroundStyle(LimeTheme.ink2)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(LimeTheme.chipBackground, in: Capsule())
    }

    private var accessibilityLabel: String {
        var parts = [
            option.id,
            "上下文 \(option.context)",
            "最大输出 \(option.maxOut)",
        ]
        if option.supportsThinking { parts.append("支持思考") }
        if option.supportsImages { parts.append("支持图像") }
        if isSearching { parts.append("搜索结果") }
        return parts.joined(separator: "，")
    }
}
