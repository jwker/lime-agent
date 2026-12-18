import SwiftUI

struct PulsingDot: View {
    @State private var isPulsing = false

    var body: some View {
        ZStack {
            Circle()
                .fill(LimeTheme.okBackground)
                .frame(width: 16, height: 16)
                .scaleEffect(isPulsing ? 1.2 : 0.7)
                .opacity(isPulsing ? 0.3 : 1)
            Circle()
                .fill(LimeTheme.ok)
                .frame(width: 8, height: 8)
        }
        .frame(width: 16, height: 16)
        .onAppear {
            withAnimation(.easeInOut(duration: 1.1).repeatForever(autoreverses: true)) {
                isPulsing = true
            }
        }
        .accessibilityHidden(true)
    }
}
