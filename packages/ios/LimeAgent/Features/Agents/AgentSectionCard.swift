import SwiftUI

struct AgentSectionCard<Content: View>: View {
    let title: String
    let content: Content

    init(_ title: String, @ViewBuilder content: () -> Content) {
        self.title = title
        self.content = content()
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text(title)
                .limeFont(13, weight: .semibold)
                .foregroundStyle(LimeTheme.ink2)
            content
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .limeGlassCard(cornerRadius: 22)
    }
}
