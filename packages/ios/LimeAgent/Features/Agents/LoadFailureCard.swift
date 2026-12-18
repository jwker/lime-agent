import SwiftUI

struct LoadFailureCard: View {
    let failure: LoadFailure
    let onRetry: () -> Void
    let onBack: (() -> Void)?

    init(failure: LoadFailure, onRetry: @escaping () -> Void, onBack: (() -> Void)? = nil) {
        self.failure = failure
        self.onRetry = onRetry
        self.onBack = onBack
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .top, spacing: 10) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .limeFont(15)
                    .foregroundStyle(LimeTheme.danger)
                    .padding(.top, 1)
                VStack(alignment: .leading, spacing: 2) {
                    Text(failure.message)
                        .limeFont(14)
                        .foregroundStyle(LimeTheme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    if let hint = failure.hint, !hint.isEmpty {
                        Text(hint)
                            .limeFont(12)
                            .foregroundStyle(LimeTheme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
            }
            .accessibilityElement(children: .combine)

            Button(action: onRetry) {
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

            if let onBack {
                Button(action: onBack) {
                    Text("返回列表")
                        .limeFont(14, weight: .semibold)
                        .multilineTextAlignment(.center)
                        .padding(.vertical, 6)
                        .frame(maxWidth: .infinity)
                        .frame(minHeight: 38)
                }
                .buttonStyle(.glass)
                .tint(LimeTheme.ink)
            }
        }
        .padding(16)
        .limeGlassCard(cornerRadius: 22)
        .limeReadableWidth(LimeLayout.formMaxWidth)
        .padding(.horizontal, 16)
        .padding(.top, 12)
    }
}
