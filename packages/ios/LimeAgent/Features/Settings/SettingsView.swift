import SwiftUI

struct SettingsView: View {
    @Bindable var model: SettingsModel
    let home: HomeModel
    @Environment(\.dismiss) private var dismiss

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
        .presentationDetents([.height(560), .large])
    }

    private var serverAddressSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("服务器地址")
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(LimeTheme.ink2)
                .padding(.horizontal, 4)

            HStack(spacing: 10) {
                Image(systemName: "globe")
                    .font(.system(size: 15, weight: .medium))
                    .foregroundStyle(LimeTheme.ink3)
                    .frame(width: 18)
                    .accessibilityHidden(true)

                ZStack(alignment: .leading) {
                    if model.serverAddressDraft.isEmpty {
                        Text(verbatim: "http://192.168.1.20:8787")
                            .font(.system(size: 13.5, design: .monospaced))
                            .foregroundStyle(LimeTheme.ink3)
                            .tint(LimeTheme.ink3)
                            .allowsHitTesting(false)
                    }
                    TextField("", text: $model.serverAddressDraft)
                        .textFieldStyle(.plain)
                        .font(.system(size: 13.5, design: .monospaced))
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
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(LimeTheme.ink3)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 14)
            .frame(height: 48)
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
                    .font(.system(size: 13, weight: .semibold))
                    .frame(maxWidth: .infinity)
                    .frame(height: 38)
                }
                .buttonStyle(.glass)
                .tint(LimeTheme.ink)
                .disabled(model.isBusy)
                .padding(.top, 2)
            }
        }
    }

    private var connectionCard: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                Circle()
                    .fill(model.connectionState == .connected ? LimeTheme.ok : LimeTheme.danger)
                    .frame(width: 8, height: 8)

                VStack(alignment: .leading, spacing: 2) {
                    Text(model.connectionTitle)
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(LimeTheme.ink)
                    Text(model.connectionDetail)
                        .font(.system(size: 12))
                        .foregroundStyle(LimeTheme.ink2)
                        .lineLimit(2)
                }

                Spacer(minLength: 8)

                Button {
                    home.launch { await model.reverify() }
                } label: {
                    HStack(spacing: 5) {
                        if model.isVerifying {
                            ProgressView()
                                .controlSize(.mini)
                        }
                        Text(model.isVerifying ? "验证中…" : "重新验证")
                            .font(.system(size: 12.5, weight: .semibold))
                    }
                    .frame(height: 32)
                    .padding(.horizontal, 4)
                }
                .buttonStyle(.glass)
                .controlSize(.small)
                .disabled(model.isBusy)
                .accessibilityLabel("重新验证")
            }
            .padding(.vertical, 12)

            Divider()
                .overlay(LimeTheme.glassEdge)

            HStack(spacing: 12) {
                Image(systemName: "lock")
                    .font(.system(size: 14, weight: .medium))
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 30, height: 30)
                    .background(
                        RoundedRectangle(cornerRadius: 9, style: .continuous)
                            .fill(LimeTheme.fieldBackground)
                    )
                    .accessibilityHidden(true)

                VStack(alignment: .leading, spacing: 2) {
                    Text("访问令牌")
                        .font(.system(size: 14, weight: .semibold))
                        .foregroundStyle(LimeTheme.ink)
                    Text("已保存在本机钥匙串")
                        .font(.system(size: 12))
                        .foregroundStyle(LimeTheme.ink2)
                }

                Spacer(minLength: 0)
            }
            .padding(.vertical, 12)
        }
        .padding(.horizontal, 14)
        .limeGlassCard(cornerRadius: 20)
    }

    @ViewBuilder
    private var resultSection: some View {
        if let status = model.statusMessage {
            HStack(spacing: 8) {
                Image(systemName: "checkmark.circle.fill")
                    .font(.system(size: 14))
                    .foregroundStyle(LimeTheme.ok)
                Text(status)
                    .font(.system(size: 13, weight: .medium))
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
                    .font(.system(size: 13))
                    .foregroundStyle(LimeTheme.danger)
                    .padding(.top, 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(errorMessage)
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(LimeTheme.danger)
                    if let hint = model.errorHint, !hint.isEmpty {
                        Text(hint)
                            .font(.system(size: 12))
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
                .font(.system(size: 15, weight: .semibold))
                .foregroundStyle(LimeTheme.danger)
                .frame(maxWidth: .infinity)
                .frame(height: 46)
        }
        .buttonStyle(.glass)
        .tint(LimeTheme.danger)
        .padding(.top, 2)
    }

    private var versionFooter: some View {
        Text(model.versionText)
            .font(.system(size: 11))
            .foregroundStyle(LimeTheme.ink2)
            .multilineTextAlignment(.center)
            .frame(maxWidth: .infinity)
            .padding(.top, 2)
    }
}
