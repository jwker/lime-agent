import SwiftUI

struct ConnectionErrorView: View {
    let model: HomeModel
    let message: String
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .limeFont(15)
                            .foregroundStyle(LimeTheme.danger)
                            .padding(.top, 1)
                            .accessibilityHidden(true)
                        Text(message)
                            .limeFont(14)
                            .foregroundStyle(LimeTheme.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("连接异常：\(message)")

                    if dynamicTypeSize.isAccessibilitySize {
                        VStack(spacing: 10) {
                            retryButton
                            settingsButton
                        }
                    } else {
                        HStack(spacing: 10) {
                            retryButton
                            settingsButton
                        }
                    }
                }
                .padding(16)
                .limeGlassCard(cornerRadius: 22)

                Text("连接信息")
                    .limeFont(12, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink2)
                    .padding(.horizontal, 4)

                VStack(spacing: 0) {
                    infoRow(label: "服务器", value: model.connection.serverAddress, monospaced: true, valueColor: LimeTheme.ink)
                    Divider()
                        .overlay(LimeTheme.glassEdge)
                    infoRow(label: "状态", value: "无法连接", monospaced: false, valueColor: LimeTheme.danger)
                }
                .padding(.horizontal, 14)
                .padding(.vertical, 4)
                .limeGlassCard(cornerRadius: 18)
            }
            .limeReadableWidth(LimeLayout.formMaxWidth)
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
        .onAppear {
            LimeAccessibility.announce("连接异常：\(message)")
        }
    }

    private var retryButton: some View {
        Button {
            model.launch { await model.retryConnection() }
        } label: {
            Text("重试")
                .limeFont(14, weight: .semibold)
                .foregroundStyle(LimeTheme.accentForeground)
                .multilineTextAlignment(.center)
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity)
                .frame(minHeight: 38)
        }
        .buttonStyle(.glassProminent)
        .tint(LimeTheme.accent)
        .accessibilityLabel("重试连接")
    }

    private var settingsButton: some View {
        Button {
            model.openSettings()
        } label: {
            Text("前往设置")
                .limeFont(14, weight: .semibold)
                .multilineTextAlignment(.center)
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity)
                .frame(minHeight: 38)
        }
        .buttonStyle(.glass)
        .tint(LimeTheme.ink)
        .accessibilityLabel("前往设置")
        .accessibilityHint("检查服务器地址和访问令牌")
    }

    @ViewBuilder
    private func infoRow(
        label: String,
        value: String,
        monospaced: Bool,
        valueColor: Color
    ) -> some View {
        Group {
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 4) {
                    labelText(label)
                    valueText(value, monospaced: monospaced, color: valueColor)
                }
            } else {
                HStack(alignment: .firstTextBaseline, spacing: 12) {
                    labelText(label)
                    Spacer(minLength: 8)
                    valueText(value, monospaced: monospaced, color: valueColor)
                        .multilineTextAlignment(.trailing)
                }
            }
        }
        .padding(.vertical, 11)
        .accessibilityElement(children: .combine)
    }

    private func labelText(_ label: String) -> some View {
        Text(label)
            .limeFont(13)
            .foregroundStyle(LimeTheme.ink2)
    }

    private func valueText(_ value: String, monospaced: Bool, color: Color) -> some View {
        Text(value)
            .limeFont(monospaced ? 12.5 : 13, design: monospaced ? .monospaced : .default)
            .foregroundStyle(color)
            .fixedSize(horizontal: false, vertical: true)
    }
}
