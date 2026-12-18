import SwiftUI

extension View {
    func limeGlassCard(cornerRadius: CGFloat = 22) -> some View {
        background {
            RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                .fill(LimeTheme.glassStrong)
                .overlay(
                    RoundedRectangle(cornerRadius: cornerRadius, style: .continuous)
                        .stroke(LimeTheme.glassEdge, lineWidth: 1)
                )
                .shadow(color: .black.opacity(0.10), radius: 18, x: 0, y: 14)
                .shadow(color: .black.opacity(0.06), radius: 1.5, x: 0, y: 1)
        }
    }
}
