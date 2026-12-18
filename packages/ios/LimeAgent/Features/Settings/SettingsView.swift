import SwiftUI

struct SettingsView: View {
    @Bindable var model: SettingsModel
    let home: HomeModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    serverAddressSection
                    connectionCard
                    resultSection
                    logoutButton
                    versionFooter
                }
                .limeReadableWidth(LimeLayout.formMaxWidth)
                .padding(.horizontal, 16)
                .padding(.top, 8)
                .padding(.bottom, 24)
            }
            .scrollDismissesKeyboard(.interactively)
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
        VStack(alignment: .leading, spacing: 8) {
            Text("服务器地址")
                .limeFont(12, weight: .semibold)
                .foregroundStyle(LimeTheme.ink2)
                .padding(.horizontal, 4)

            HStack(spacing: 10) {
                Image(systemName: "globe")
                    .limeFont(15, weight: .medium)
                    .foregroundStyle(LimeTheme.ink3)
                    .frame(width: 18)
                    .accessibilityHidden(true)

                ZStack(alignment: .leading) {
                    if model.serverAddressDraft.isEmpty {
                        Text(verbatim: "http://192.168.1.20:8787")
                            .limeFont(13.5, design: .monospaced)
                            .foregroundStyle(LimeTheme.ink3)
                            .tint(LimeTheme.ink3)
                            .allowsHitTesting(false)
                    }
                    TextField("", text: $model.serverAddressDraft)
                        .textFieldStyle(.plain)
                        .limeFont(13.5, design: .monospaced)
                        .foregroundStyle(LimeTheme.ink)
                        .tint(LimeTheme.ink)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .keyboardType(.URL)
                        .submitLabel(.done)
                        .disabled(model.isBusy)
                        .accessibilityLabel("服务器地址")
                }

                Image(systemName: "pencil")
                    .limeFont(13, weight: .medium)
                    .foregroundStyle(LimeTheme.ink3)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .padding(.vertical, 8)
            .frame(minHeight: 48)
            .background(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .fill(LimeTheme.fieldBackground)
            )
            .overlay(
                RoundedRectangle(cornerRadius: 16, style: .continuous)
                    .stroke(LimeTheme.glassEdge, lineWidth: 1)
            )

            if model.hasAddressChanges {
                Button {
                    home.launch { await model.saveAddressAndVerify() }
                } label: {
                    HStack(spacing: 7) {
                        if model.isSaving {
                            ProgressView()
                                .controlSize(.small)
                                .tint(LimeTheme.ink)
                            Text("正在验证…")
                        } else {
                            Text("保存并重新验证")
                        }
                    }
                    .limeFont(13, weight: .semibold)
                    .multilineTextAlignment(.center)
                    .padding(.vertical, 6)
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: 38)
                }
                .buttonStyle(.glass)
                .tint(LimeTheme.ink)
                .disabled(model.isBusy)
                .padding(.top, 2)
                .accessibilityLabel(model.isSaving ? "正在保存并验证" : "保存并重新验证")
            }
        }
    }

    private var connectionCard: some View {
        VStack(spacing: 0) {
            Group {
                if dynamicTypeSize.isAccessibilitySize {
                    VStack(alignment: .leading, spacing: 10) {
                        connectionStatus
                        reverifyButton
                    }
                } else {
                    HStack(spacing: 12) {
                        connectionStatus
                        Spacer(minLength: 8)
                        reverifyButton
                    }
                }
            }
            .padding(.vertical, 12)

            Divider()
                .overlay(LimeTheme.glassEdge)

            HStack(spacing: 12) {
                Image(systemName: "lock")
                    .limeFont(14, weight: .medium)
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 30, height: 30)
                    .background(
                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                            .fill(LimeTheme.fieldBackground)
                    )
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 2) {
                    Text("访问令牌")
                        .limeFont(14, weight: .semibold)
                        .foregroundStyle(LimeTheme.ink)
                    Text("已保存在本机钥匙串")
                        .limeFont(12)
                        .foregroundStyle(LimeTheme.ink2)
                }

                Spacer(minLength: 0)
            }
            .padding(.vertical, 12)
        }
        .padding(.horizontal, 14)
        .limeGlassCard(cornerRadius: 20)
    }

    private var connectionStatus: some View {
        HStack(alignment: .top, spacing: 12) {
            Circle()
                .fill(model.connectionState == .connected ? LimeTheme.ok : LimeTheme.danger)
                .frame(width: 8, height: 8)
                .padding(.top, 5)
                .accessibilityHidden(true)

            VStack(alignment: .leading, spacing: 2) {
                Text(model.connectionTitle)
                    .limeFont(14, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink)
                Text(model.connectionDetail)
                    .limeFont(12)
                    .foregroundStyle(LimeTheme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .accessibilityElement(children: .combine)
        .accessibilityLabel("\(model.connectionTitle)，\(model.connectionDetail)")
    }

    private var reverifyButton: some View {
        Button {
            home.launch { await model.reverify() }
        } label: {
            HStack(spacing: 5) {
                if model.isVerifying {
                    ProgressView()
                        .controlSize(.mini)
                        .accessibilityHidden(true)
                }
                Text(model.isVerifying ? "验证中…" : "重新验证")
                    .limeFont(12.5, weight: .semibold)
            }
            .padding(.vertical, 6)
            .frame(minHeight: 32)
            .padding(.horizontal, 4)
        }
        .buttonStyle(.glass)
        .controlSize(.small)
        .disabled(model.isBusy)
        .accessibilityLabel(model.isVerifying ? "正在验证连接" : "重新验证连接")
    }

    @ViewBuilder
    private var resultSection: some View {
        if let status = model.statusMessage {
            HStack(spacing: 8) {
                Image(systemName: "checkmark.circle.fill")
                    .limeFont(14)
                    .foregroundStyle(LimeTheme.ok)
                Text(status)
                    .limeFont(13, weight: .medium)
                    .foregroundStyle(LimeTheme.ink)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 4)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(status)
        }

        if let errorMessage = model.errorMessage {
            let combinedLabel = [errorMessage, model.errorHint]
                .compactMap { $0 }
                .filter { !$0.isEmpty }
                .joined(separator: "，")
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "exclamationmark.circle.fill")
                    .limeFont(13)
                    .foregroundStyle(LimeTheme.danger)
                    .padding(.top, 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(errorMessage)
                        .limeFont(13, weight: .medium)
                        .foregroundStyle(LimeTheme.danger)
                    if let hint = model.errorHint, !hint.isEmpty {
                        Text(hint)
                            .limeFont(12)
                            .foregroundStyle(LimeTheme.ink2)
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 4)
            .accessibilityElement(children: .combine)
            .accessibilityLabel(combinedLabel)
        }
    }

    private var logoutButton: some View {
        Button {
            home.logout()
        } label: {
            Text("退出登录")
                .limeFont(15, weight: .semibold)
                .foregroundStyle(LimeTheme.danger)
                .multilineTextAlignment(.center)
                .padding(.vertical, 8)
                .frame(maxWidth: .infinity)
                .frame(minHeight: 46)
        }
        .buttonStyle(.glass)
        .tint(LimeTheme.danger)
        .padding(.top, 2)
    }

    private var versionFooter: some View {
        Text(model.versionText)
            .limeFont(11)
            .foregroundStyle(LimeTheme.ink2)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.top, 2)
    }
}
