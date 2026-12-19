import SwiftUI

struct SettingsView: View {
    @Bindable var model: SettingsModel
    let home: HomeModel
    @Environment(\.dismiss) private var dismiss
    @AppStorage(LimeBackground.storageKey) private var backgroundKey = LimeBackground.defaultKey

    private let backgroundColumns = [GridItem(.adaptive(minimum: 62), spacing: 10)]

    var body: some View {
        NavigationStack {
            ZStack {
                LimeAmbientBackground()
                Form {
                    serverAddressSection
                    connectionSection
                    resultSection
                    backgroundSection
                    logoutSection
                }
                .scrollContentBackground(.hidden)
                .scrollDismissesKeyboard(.interactively)
            }
            .navigationTitle("设置")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") {
                        dismiss()
                    }
                }
            }
        }
        .presentationDragIndicator(.visible)
        .presentationDetents([.fraction(0.72), .large])
        .onChange(of: model.statusMessage) { _, status in
            if let status, !status.isEmpty {
                LimeAccessibility.announce(status)
            }
        }
        .onChange(of: model.errorMessage) { _, error in
            if let error, !error.isEmpty {
                let hint = model.errorHint ?? ""
                LimeAccessibility.announce(hint.isEmpty ? error : "\(error)，\(hint)")
            }
        }
    }

    private var serverAddressSection: some View {
        Section {
            TextField("http://192.168.1.20:8787", text: $model.serverAddressDraft)
                .font(.system(.body, design: .monospaced))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.URL)
                .submitLabel(.done)
                .disabled(model.isBusy)
                .accessibilityLabel("服务器地址")

            if model.hasAddressChanges {
                Button {
                    home.launch { await model.saveAddressAndVerify() }
                } label: {
                    HStack(spacing: 8) {
                        if model.isSaving {
                            ProgressView()
                                .controlSize(.small)
                                .accessibilityHidden(true)
                        }
                        Text(model.isSaving ? "正在验证…" : "保存并重新验证")
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .disabled(model.isBusy)
                .accessibilityLabel(model.isSaving ? "正在保存并验证" : "保存并重新验证")
            }
        } header: {
            Text("服务器地址")
        }
    }

    private var connectionSection: some View {
        Section {
            Button {
                home.launch { await model.reverify() }
            } label: {
                HStack(spacing: 8) {
                    if model.isVerifying {
                        ProgressView()
                            .controlSize(.small)
                            .accessibilityHidden(true)
                    }
                    Text(model.isVerifying ? "验证中…" : "重新验证")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .disabled(model.isBusy)
            .accessibilityLabel(model.isVerifying ? "正在验证连接" : "重新验证连接")

            connectionStatus

            Label {
                VStack(alignment: .leading, spacing: 2) {
                    Text("访问令牌")
                        .foregroundStyle(LimeTheme.ink)
                    Text("已保存在本机钥匙串")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
            } icon: {
                Image(systemName: "lock")
                    .foregroundStyle(.secondary)
            }
            .accessibilityElement(children: .combine)
        } header: {
            Text("连接")
        }
    }

    private var connectionStatus: some View {
        HStack(alignment: .top, spacing: 10) {
            Circle()
                .fill(model.connectionState == .connected ? LimeTheme.ok : LimeTheme.danger)
                .frame(width: 8, height: 8)
                .padding(.top, 5)
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 2) {
                Text(model.connectionTitle)
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(LimeTheme.ink)
                Text(model.connectionDetail)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(model.connectionTitle)，\(model.connectionDetail)")
    }

    @ViewBuilder
    private var resultSection: some View {
        if model.statusMessage != nil || model.errorMessage != nil {
            Section {
                if let status = model.statusMessage {
                    Label(status, systemImage: "checkmark.circle.fill")
                        .font(.subheadline)
                        .foregroundStyle(LimeTheme.ok)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityLabel(status)
                }

                if let errorMessage = model.errorMessage {
                    let combinedLabel = [errorMessage, model.errorHint]
                        .compactMap { $0 }
                        .filter { !$0.isEmpty }
                        .joined(separator: "，")
                    VStack(alignment: .leading, spacing: 4) {
                        Label {
                            Text(errorMessage)
                                .fixedSize(horizontal: false, vertical: true)
                        } icon: {
                            Image(systemName: "exclamationmark.circle.fill")
                        }
                        .font(.subheadline)
                        .foregroundStyle(LimeTheme.danger)

                        if let hint = model.errorHint, !hint.isEmpty {
                            Text(hint)
                                .font(.footnote)
                                .foregroundStyle(.secondary)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }
                    .accessibilityElement(children: .combine)
                    .accessibilityLabel(combinedLabel)
                }
            }
        }
    }

    private var backgroundSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 10) {
                Text("渐变")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.secondary)
                LazyVGrid(columns: backgroundColumns, spacing: 12) {
                    ForEach(LimeBackground.gradientPresets) { preset in
                        backgroundSwatch(preset)
                    }
                }
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .contain)

            VStack(alignment: .leading, spacing: 10) {
                Text("纯色")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(.secondary)
                LazyVGrid(columns: backgroundColumns, spacing: 12) {
                    ForEach(LimeBackground.solidPresets) { preset in
                        backgroundSwatch(preset)
                    }
                }
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .contain)
        } header: {
            Text("背景")
        }
    }

    private func backgroundSwatch(_ preset: LimeBackgroundPreset) -> some View {
        let selected = backgroundKey == preset.id
        return Button {
            backgroundKey = preset.id
            LimeAccessibility.announce("已切换背景：\(preset.name)")
        } label: {
            VStack(spacing: 5) {
                ZStack(alignment: .topTrailing) {
                    LimeBackgroundLayer(preset: preset)
                        .frame(maxWidth: .infinity)
                        .frame(height: 42)
                        .clipShape(
                            RoundedRectangle(cornerRadius: LimeRadius.chip, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: LimeRadius.chip, style: .continuous)
                                .stroke(
                                    selected ? LimeTheme.accent : LimeTheme.glassEdge,
                                    lineWidth: selected ? 2 : 1
                                )
                        )

                    if selected {
                        Image(systemName: "checkmark.circle.fill")
                            .font(.footnote.weight(.semibold))
                            .foregroundStyle(LimeTheme.accentForeground)
                            .padding(4)
                            .background(Circle().fill(LimeTheme.accent))
                            .padding(3)
                            .accessibilityHidden(true)
                    }
                }

                Text(preset.name)
                    .font(.caption.weight(selected ? .semibold : .regular))
                    .foregroundStyle(selected ? LimeTheme.ink : LimeTheme.ink2)
                    .lineLimit(1)
                    .minimumScaleFactor(0.8)
            }
            .frame(maxWidth: .infinity)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(preset.name)，\(preset.rule)")
        .accessibilityValue(selected ? "已选中" : "")
        .accessibilityAddTraits(selected ? .isSelected : [])
        .accessibilityHint("切换到\(preset.name)背景")
    }

    private var logoutSection: some View {
        Section {
            Button(role: .destructive) {
                home.logout()
            } label: {
                Text("退出登录")
                    .frame(maxWidth: .infinity, alignment: .center)
            }
            .accessibilityLabel("退出登录")
        } footer: {
            Text(model.versionText)
                .font(.footnote)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .frame(maxWidth: .infinity)
                .padding(.top, 4)
        }
    }
}
