import SwiftUI

struct PulsingDot: View {
    var body: some View {
        ProgressView()
            .controlSize(.mini)
            .tint(LimeTheme.ok)
            .frame(width: 16, height: 16)
            .accessibilityHidden(true)
    }
}
