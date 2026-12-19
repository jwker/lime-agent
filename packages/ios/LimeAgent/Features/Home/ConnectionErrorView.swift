import SwiftUI

struct ConnectionErrorView: View {
    let model: HomeModel
    let message: String

    var body: some View {
        Form {
            Section {
                Label {
                    Text(message)
                        .fixedSize(horizontal: false, vertical: true)
                        .accessibilityLabel("连接异常：\(message)")
                } icon: {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(LimeTheme.danger)
                }

                Button {
                    model.launch { await model.retryConnection() }
                } label: {
                    Label("重试", systemImage: "arrow.clockwise")
                }
                .accessibilityLabel("重试连接")

                Button {
                    model.openSettings()
                } label: {
                    Label("前往设置", systemImage: "gearshape")
                }
                .accessibilityLabel("前往设置")
                .accessibilityHint("检查服务器地址和访问令牌")
            }

            Section("连接信息") {
                LabeledContent("服务器") {
                    Text(model.connection.serverAddress)
                        .font(.system(.body, design: .monospaced))
                        .foregroundStyle(LimeTheme.ink)
                        .multilineTextAlignment(.trailing)
                        .textSelection(.enabled)
                }
                LabeledContent("状态") {
                    Text("无法连接")
                        .foregroundStyle(LimeTheme.danger)
                }
            }
        }
        .scrollContentBackground(.hidden)
        .tint(LimeTheme.accent)
        .onAppear {
            LimeAccessibility.announce("连接异常：\(message)")
        }
    }
}
