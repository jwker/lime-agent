import SwiftUI

struct ChatView: View {
    let agentId: String
    let agentName: String
    let sessionId: String?

    var body: some View {
        ZStack {
            LimeAmbientBackground()
            VStack(spacing: 12) {
                Image(systemName: "bubble.left.and.bubble.right")
                    .font(.system(size: 24, weight: .medium))
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 54, height: 54)
                    .background(
                        RoundedRectangle(cornerRadius: 16, style: .continuous)
                            .fill(LimeTheme.fieldBackground)
                    )
                Text(emptyMessage)
                    .font(.system(size: 14))
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
            }
            .padding(.horizontal, 32)
        }
        .navigationTitle(agentName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
    }

    private var emptyMessage: String {
        sessionId == nil ? "还没有消息，输入第一条消息开始会话" : "这个会话还没有消息"
    }
}
