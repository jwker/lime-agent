import SwiftUI

struct ConnectedPlaceholderView: View {
    let serverAddress: String

    var body: some View {
        ZStack {
            LimeAmbientBackground()
            VStack(spacing: 14) {
                LimeBrandBadge(size: 64)
                Text("已连接")
                    .font(.system(size: 24, weight: .bold))
                    .foregroundStyle(LimeTheme.ink)
                Text(serverAddress)
                    .font(.system(size: 13, design: .monospaced))
                    .foregroundStyle(LimeTheme.ink2)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 7)
                    .background(Capsule().fill(LimeTheme.fieldBackground))
                    .overlay(Capsule().stroke(LimeTheme.glassEdge, lineWidth: 1))
                    .accessibilityLabel("已连接服务器 \(serverAddress)")
            }
            .padding(.horizontal, 24)
            .multilineTextAlignment(.center)
        }
    }
}
