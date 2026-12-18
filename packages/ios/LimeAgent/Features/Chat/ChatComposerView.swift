import SwiftUI

struct ChatComposerView: View {
    let model: ChatModel

    @State private var draft = ""
    @FocusState private var isFocused: Bool
    @ScaledMetric(relativeTo: .body) private var actionButtonSize: CGFloat = 38

    private var canSend: Bool {
        !model.isRunning
            && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            if model.isRunning {
                Text(model.isStopping ? "停止中…" : "正在回复，点按方块停止")
                    .limeFont(12)
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 4)
                    .fixedSize(horizontal: false, vertical: true)
                    .accessibilityLabel(model.isStopping ? "正在停止回复" : "正在回复，点按停止按钮可停止")
                    .accessibilityIdentifier("chat-running-hint")
            }

            HStack(alignment: .bottom, spacing: 10) {
                TextField("输入消息…", text: $draft, axis: .vertical)
                    .lineLimit(1...5)
                    .limeFont(15)
                    .foregroundStyle(LimeTheme.ink)
                    .tint(LimeTheme.ink)
                    .focused($isFocused)
                    .disabled(model.isRunning)
                    .padding(.horizontal, 14)
                    .padding(.vertical, 10)
                    .background(
                        RoundedRectangle(cornerRadius: 20, style: .continuous)
                            .fill(LimeTheme.fieldBackground)
                    )
                    .overlay(
                        RoundedRectangle(cornerRadius: 20, style: .continuous)
                            .stroke(LimeTheme.glassEdge, lineWidth: 1)
                    )
                    .accessibilityLabel("消息输入")
                    .accessibilityIdentifier("chat-composer-input")

                Button {
                    send()
                } label: {
                    Image(systemName: "arrow.up")
                        .limeFont(15, weight: .semibold)
                        .foregroundStyle(LimeTheme.accentForeground)
                        .frame(width: actionButtonSize, height: actionButtonSize)
                        .background(
                            RoundedRectangle(cornerRadius: 13, style: .continuous)
                                .fill(LimeTheme.accent)
                        )
                }
                .buttonStyle(.plain)
                .disabled(!canSend)
                .opacity(canSend ? 1 : 0.35)
                .accessibilityLabel("发送")
                .accessibilityIdentifier("chat-send-button")

                if model.isRunning {
                    Button {
                        model.stop()
                    } label: {
                        Image(systemName: "stop.fill")
                            .limeFont(14, weight: .semibold)
                            .foregroundStyle(LimeTheme.accentForeground)
                            .frame(width: actionButtonSize, height: actionButtonSize)
                            .background(
                                RoundedRectangle(cornerRadius: 13, style: .continuous)
                                    .fill(LimeTheme.accent)
                            )
                    }
                    .buttonStyle(.plain)
                    .disabled(model.isStopping)
                    .opacity(model.isStopping ? 0.45 : 1)
                    .accessibilityLabel(model.isStopping ? "停止中…" : "停止")
                    .accessibilityIdentifier("chat-stop-button")
                }
            }
        }
        .limeReadableWidth(LimeLayout.chatMaxWidth)
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 8)
        .background(
            Rectangle()
                .fill(.ultraThinMaterial)
                .overlay(alignment: .top) {
                    Rectangle()
                        .fill(LimeTheme.line)
                        .frame(height: 0.5)
                }
        )
        .onChange(of: model.isRunning) { _, isRunning in
            if isRunning {
                LimeAccessibility.announce("正在回复")
            } else {
                isFocused = true
                LimeAccessibility.announce("回复已结束")
            }
        }
    }

    private func send() {
        guard canSend else { return }
        if model.send(draft) {
            draft = ""
        }
    }
}
