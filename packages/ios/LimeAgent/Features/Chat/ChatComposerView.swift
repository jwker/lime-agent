import SwiftUI

struct ChatComposerView: View {
    let model: ChatModel

    @State private var draft = ""
    @ScaledMetric(relativeTo: .body) private var actionButtonSize: CGFloat = 38

    private var canSend: Bool {
        model.canSendMessage
            && !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    var body: some View {
        GlassEffectContainer(spacing: 10) {
            VStack(alignment: .leading, spacing: 8) {
                if model.isDirectModel {
                    DirectModelControl(model: model)
                }

                if model.isRunning {
                    Label(
                        model.isStopping ? "停止中…" : "正在回复，点按方块停止",
                        systemImage: model.isStopping ? "hourglass" : "ellipsis.bubble"
                    )
                    .limeFont(12)
                    .foregroundStyle(LimeTheme.ink2)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
                    .fixedSize(horizontal: false, vertical: true)
                    .glassEffect(.regular, in: Capsule())
                    .accessibilityLabel(model.isStopping ? "正在停止回复" : "正在回复，点按停止按钮可停止")
                    .accessibilityIdentifier("chat-running-hint")
                }

                HStack(alignment: .center, spacing: 6) {
                    TextField("输入消息…", text: $draft, axis: .vertical)
                        .font(.body)
                        .foregroundStyle(LimeTheme.ink)
                        .tint(LimeTheme.ink)
                        .lineLimit(1...6)
                        .textFieldStyle(.plain)
                        .submitLabel(.send)
                        .onSubmit {
                            send()
                        }
                        .disabled(model.isRunning)
                        .padding(.leading, 16)
                        .padding(.vertical, 12)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .accessibilityLabel("消息输入")
                        .accessibilityValue(
                            model.visibility.allowsAttachments ? "支持附件" : "仅支持文本输入"
                        )
                        .accessibilityIdentifier("chat-composer-input")

                    Button {
                        if model.isRunning {
                            model.stop()
                        } else {
                            send()
                        }
                    } label: {
                        Image(systemName: model.isRunning ? "stop.fill" : "arrow.up")
                            .limeFont(16, weight: .semibold)
                            .foregroundStyle(LimeTheme.ink)
                            .frame(width: actionButtonSize, height: actionButtonSize)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(model.isRunning ? model.isStopping : !canSend)
                    .opacity(
                        model.isRunning
                            ? (model.isStopping ? 0.45 : 1)
                            : (canSend ? 1 : 0.45)
                    )
                    .padding(.trailing, 7)
                    .accessibilityLabel(
                        model.isRunning
                            ? (model.isStopping ? "停止中…" : "停止")
                            : "发送"
                    )
                    .accessibilityIdentifier(
                        model.isRunning ? "chat-stop-button" : "chat-send-button"
                    )
                }
                .frame(minHeight: 52)
                .glassEffect(
                    .regular.interactive(),
                    in: RoundedRectangle(cornerRadius: 26, style: .continuous)
                )
                .accessibilityElement(children: .contain)
            }
        }
        .limeReadableWidth(LimeLayout.chatMaxWidth)
        .padding(.horizontal, 16)
        .padding(.top, 8)
        .padding(.bottom, 10)
        .onChange(of: model.isRunning) { _, isRunning in
            if isRunning {
                LimeAccessibility.announce("正在回复")
            } else {
                LimeAccessibility.announce("回复已结束")
            }
        }
    }

    private func send() {
        guard canSend else { return }
        if model.send(draft) {
            draft = ""
            LimeKeyboard.dismiss()
        }
    }
}
