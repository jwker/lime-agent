import SwiftUI

enum LimeRadius {
    static let card: CGFloat = 22
    static let field: CGFloat = 16
    static let chip: CGFloat = 10
}

struct LimeMetadataField: View {
    let label: String
    let value: String
    var monospaced = false
    var emptyText = "无"

    var body: some View {
        LabeledContent {
            Text(value.isEmpty ? emptyText : value)
                .font(monospaced ? .system(.subheadline, design: .monospaced) : .subheadline)
                .foregroundStyle(value.isEmpty ? LimeTheme.ink2 : LimeTheme.ink)
                .multilineTextAlignment(.trailing)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        } label: {
            Text(label)
                .font(.subheadline)
                .foregroundStyle(LimeTheme.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
    }
}
