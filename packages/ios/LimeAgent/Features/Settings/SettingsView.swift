import SwiftUI

struct SettingsView: View {
    @Bindable var model: SettingsModel
    let home: HomeModel
    @Environment(\.dismiss) private var dismiss
    @AppStorage(LimeBackground.storageKey) private var backgroundKey = LimeBackground.defaultKey
    @State private var isBackgroundPickerPresented = false

    var body: some View {
        NavigationStack {
            ZStack(alignment: .bottom) {
                LimeAmbientBackground()
                Form {
                    connectionSection
                    serversSection
                    resultSection
                    backgroundSection
                    logoutSection
                }
                .scrollContentBackground(.hidden)
                .scrollDismissesKeyboard(.interactively)

                if let status = model.statusMessage {
                    statusToast(status)
                        .padding(.horizontal, 20)
                        .padding(.bottom, 20)
                        .transition(.move(edge: .bottom).combined(with: .opacity))
                        .accessibilityHidden(true)
                }
            }
            .animation(.snappy(duration: 0.25), value: model.statusMessage)
            .task(id: model.statusMessage) {
                guard let status = model.statusMessage else { return }
                try? await Task.sleep(for: .seconds(1.8))
                guard !Task.isCancelled else { return }
                model.clearStatus(status)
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
        .sheet(isPresented: $isBackgroundPickerPresented) {
            BackgroundPickerSheet(selection: $backgroundKey)
        }
        .sheet(item: $model.loginSheet) { sheet in
            LoginSheetView(model: sheet.model, title: sheet.title)
        }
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

    private func statusToast(_ message: String) -> some View {
        HStack(spacing: 8) {
            Image(systemName: "checkmark.circle.fill")
                .foregroundStyle(LimeTheme.ok)
                .accessibilityHidden(true)
            Text(message)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(LimeTheme.ink)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 11)
        .glassEffect(.regular, in: Capsule())
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(message)
    }

    private var connectionSection: some View {
        Section {
            LabeledContent("服务器地址") {
                Text(model.serverAddress)
                    .font(.system(.body, design: .monospaced))
                    .foregroundStyle(LimeTheme.ink)
                    .multilineTextAlignment(.trailing)
                    .textSelection(.enabled)
                    .accessibilityLabel("服务器地址，\(model.serverAddress)")
            }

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

    private var serversSection: some View {
        Section {
            ForEach(model.savedServers) { row in
                serverRow(row)
            }

            Button {
                model.presentAddServer()
            } label: {
                Label("添加服务器", systemImage: "plus")
                    .frame(maxWidth: .infinity, alignment: .leading)
            }
            .disabled(model.isBusy)
            .accessibilityLabel("添加服务器")
        } header: {
            Text("服务器")
        } footer: {
            Text("点击其他服务器会先验证访问令牌再切换；当前服务器请在下方退出登录。")
        }
    }

    private func serverRow(_ row: SettingsModel.SavedServerRow) -> some View {
        Button {
            if row.needsRelogin {
                model.presentRelogin(address: row.address)
            } else {
                home.launch { await model.switchToSavedServer(row.address) }
            }
        } label: {
            HStack(spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(row.address)
                        .font(.system(.subheadline, design: .monospaced))
                        .foregroundStyle(LimeTheme.ink)
                        .lineLimit(1)
                        .truncationMode(.middle)
                    if row.needsRelogin {
                        Text("需要重新登录")
                            .font(.footnote)
                            .foregroundStyle(LimeTheme.noticeForeground)
                    }
                }
                Spacer(minLength: 8)
                if model.switchingAddress == row.address {
                    ProgressView()
                        .controlSize(.small)
                        .accessibilityHidden(true)
                } else if row.isCurrent {
                    Image(systemName: "checkmark")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(LimeTheme.accent)
                        .accessibilityHidden(true)
                }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .disabled(model.isBusy || row.isCurrent)
        .swipeActions(edge: .trailing, allowsFullSwipe: false) {
            if !row.isCurrent {
                Button(role: .destructive) {
                    model.removeServer(row.address)
                } label: {
                    Text("移除")
                }
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel(serverRowLabel(row))
        .accessibilityHint(
            row.isCurrent
                ? "当前服务器"
                : (row.needsRelogin ? "重新输入访问令牌" : "切换到这台服务器")
        )
    }

    private func serverRowLabel(_ row: SettingsModel.SavedServerRow) -> String {
        var parts = [row.address]
        if row.isCurrent {
            parts.append("当前")
        }
        if row.needsRelogin {
            parts.append("需要重新登录")
        }
        return parts.joined(separator: "，")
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
        if let errorMessage = model.errorMessage {
            Section {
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

    private var currentBackgroundPreset: LimeBackgroundPreset {
        LimeBackground.preset(for: backgroundKey)
    }

    private var backgroundSection: some View {
        Section {
            Button {
                isBackgroundPickerPresented = true
            } label: {
                HStack(spacing: 12) {
                    LimeBackgroundLayer(preset: currentBackgroundPreset)
                        .frame(width: 48, height: 48)
                        .clipShape(
                            RoundedRectangle(cornerRadius: LimeRadius.chip, style: .continuous)
                        )
                        .overlay(
                            RoundedRectangle(cornerRadius: LimeRadius.chip, style: .continuous)
                                .stroke(LimeTheme.glassEdge, lineWidth: 1)
                        )
                        .accessibilityHidden(true)

                    VStack(alignment: .leading, spacing: 2) {
                        Text(currentBackgroundPreset.name)
                            .foregroundStyle(LimeTheme.ink)
                        Text(currentBackgroundPreset.rule)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                    }

                    Spacer(minLength: 8)

                    Image(systemName: "chevron.right")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.tertiary)
                        .accessibilityHidden(true)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("背景，\(currentBackgroundPreset.name)，\(currentBackgroundPreset.rule)")
            .accessibilityHint("打开背景选择")
        } header: {
            Text("背景")
        }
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


private struct BackgroundPickerSheet: View {
    @Binding var selection: String
    @Environment(\.dismiss) private var dismiss

    private let columns = [GridItem(.adaptive(minimum: 68), spacing: 10)]

    var body: some View {
        NavigationStack {
            ZStack {
                LimeAmbientBackground()
                ScrollView {
                    VStack(alignment: .leading, spacing: 18) {
                        presetGroup(title: "渐变", presets: LimeBackground.gradientPresets)
                        presetGroup(title: "纯色", presets: LimeBackground.solidPresets)
                    }
                    .padding(.horizontal, 16)
                    .padding(.vertical, 12)
                }
            }
            .navigationTitle("选择背景")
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
        .presentationDetents([.medium, .large])
    }

    private func presetGroup(
        title: String,
        presets: [LimeBackgroundPreset]
    ) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(title)
                .font(.footnote.weight(.semibold))
                .foregroundStyle(.secondary)
            LazyVGrid(columns: columns, spacing: 12) {
                ForEach(presets) { preset in
                    backgroundSwatch(preset)
                }
            }
        }
        .accessibilityElement(children: .contain)
    }

    private func backgroundSwatch(_ preset: LimeBackgroundPreset) -> some View {
        let selected = selection == preset.id
        return Button {
            selection = preset.id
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
}
