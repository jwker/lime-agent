import SwiftUI

struct ConnectionErrorView: View {
    let model: HomeModel
    let message: String

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                VStack(alignment: .leading, spacing: 14) {
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .font(.system(size: 15))
                            .foregroundStyle(LimeTheme.danger)
                            .padding(.top, 1)
                        Text(message)
                            .font(.system(size: 14))
                            .foregroundStyle(LimeTheme.ink)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    HStack(spacing: 10) {
                        Button {
                            model.launch { await model.retryConnection() }
                        } label: {
                            Text("重试")
                                .font(.system(size: 14, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 38)
                        }
                        .buttonStyle(.glassProminent)
                        .tint(LimeTheme.accent)

                        Button {
                            model.openSettings()
                        } label: {
                            Text("前往设置")
                                .font(.system(size: 14, weight: .semibold))
                                .frame(maxWidth: .infinity)
                                .frame(height: 38)
                        }
                        .buttonStyle(.glass)
                        .tint(LimeTheme.ink)
                    }
                }
                .padding(16)
                .limeGlassCard(cornerRadius: 22)

                Text("连接信息")
                    .font(.system(size: 12, weight: .semibold))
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
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
    }

    private func infoRow(
        label: String,
        value: String,
        monospaced: Bool,
        valueColor: Color
    ) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            Text(label)
                .font(.system(size: 13))
                .foregroundStyle(LimeTheme.ink2)
            Spacer(minLength: 8)
            Text(value)
                .font(.system(size: monospaced ? 12.5 : 13, design: monospaced ? .monospaced : .default))
                .foregroundStyle(valueColor)
                .multilineTextAlignment(.trailing)
                .lineLimit(2)
        }
        .padding(.vertical, 11)
    }
}
