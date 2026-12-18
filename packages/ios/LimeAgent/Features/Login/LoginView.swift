import SwiftUI

struct LoginView: View {
    @Bindable var model: LoginModel
    @State private var revealsToken = false
    @FocusState private var focusedField: Field?

    private enum Field {
        case serverAddress
        case token
    }

    var body: some View {
        ZStack {
            LimeAmbientBackground()
            GeometryReader { proxy in
                ScrollView {
                    VStack(spacing: 26) {
                        hero
                        formCard
                    }
                    .padding(.horizontal, 22)
                    .padding(.top, 24)
                    .padding(.bottom, 46)
                    .frame(minHeight: proxy.size.height, alignment: .center)
                }
                .scrollBounceBehavior(.basedOnSize)
                .scrollDismissesKeyboard(.interactively)
            }
        }
    }

    private var hero: some View {
        VStack(spacing: 0) {
            LimeBrandBadge(size: 64)
            Text("Lime Agent")
                .font(.system(size: 26, weight: .bold))
                .tracking(-0.78)
                .foregroundStyle(LimeTheme.ink)
                .padding(.top, 15)
            Text("连接你的本地 Agent 服务")
                .font(.system(size: 13))
                .foregroundStyle(LimeTheme.ink2)
                .padding(.top, 5)
        }
    }

    private var formCard: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text("连接服务器")
                .font(.system(size: 16, weight: .bold))
                .tracking(-0.24)
                .foregroundStyle(LimeTheme.ink)

            fieldBlock(label: "服务器地址") {
                pillField(icon: "globe") {
                    ZStack(alignment: .leading) {
                        if model.serverAddress.isEmpty {
                            Text(verbatim: "http://192.168.1.20:8787")
                                .font(.system(size: 15))
                                .foregroundStyle(LimeTheme.ink3)
                                .tint(LimeTheme.ink3)
                                .allowsHitTesting(false)
                        }
                        TextField("", text: $model.serverAddress)
                            .textFieldStyle(.plain)
                            .font(.system(size: 15))
                            .foregroundStyle(LimeTheme.ink)
                            .tint(LimeTheme.ink)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                            .submitLabel(.next)
                            .focused($focusedField, equals: .serverAddress)
                            .onSubmit { focusedField = .token }
                            .disabled(model.isSubmitting)
                            .accessibilityLabel("服务器地址")
                    }
                }
            }
            .padding(.top, 15)

            fieldBlock(label: "访问令牌") {
                pillField(icon: "lock") {
                    ZStack(alignment: .leading) {
                        if model.token.isEmpty {
                            Text(verbatim: "访问令牌")
                                .font(.system(size: 15))
                                .foregroundStyle(LimeTheme.ink3)
                                .tint(LimeTheme.ink3)
                                .allowsHitTesting(false)
                        }
                        Group {
                            if revealsToken {
                                TextField("", text: $model.token)
                            } else {
                                SecureField("", text: $model.token)
                            }
                        }
                        .textFieldStyle(.plain)
                        .font(.system(size: 15))
                        .foregroundStyle(LimeTheme.ink)
                        .tint(LimeTheme.ink)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .submitLabel(.go)
                        .focused($focusedField, equals: .token)
                        .onSubmit { submit() }
                        .disabled(model.isSubmitting)
                        .accessibilityLabel("访问令牌")
                    }

                    Button {
                        revealsToken.toggle()
                    } label: {
                        Image(systemName: revealsToken ? "eye.slash" : "eye")
                            .font(.system(size: 16, weight: .medium))
                            .foregroundStyle(LimeTheme.ink3)
                            .frame(width: 30, height: 44)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .disabled(model.isSubmitting)
                    .accessibilityLabel(revealsToken ? "隐藏访问令牌" : "显示访问令牌")
                }
            }
            .padding(.top, 13)

            if let notice = model.noticeMessage {
                noticeView(notice)
                    .padding(.top, 12)
            }

            if let errorMessage = model.errorMessage {
                errorView(message: errorMessage, hint: model.errorHint)
                    .padding(.top, 12)
            }

            connectButton
                .padding(.top, 18)

            footnote
                .padding(.top, 13)
        }
        .padding(.horizontal, 16)
        .padding(.top, 20)
        .padding(.bottom, 18)
        .background {
            RoundedRectangle(cornerRadius: 26, style: .continuous)
                .fill(LimeTheme.glassStrong)
                .overlay(
                    RoundedRectangle(cornerRadius: 26, style: .continuous)
                        .stroke(LimeTheme.glassEdge, lineWidth: 1)
                )
                .shadow(color: .black.opacity(0.10), radius: 18, x: 0, y: 14)
                .shadow(color: .black.opacity(0.06), radius: 1.5, x: 0, y: 1)
        }
    }

    private func fieldBlock<Content: View>(
        label: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 7) {
            Text(label)
                .font(.system(size: 12, weight: .semibold))
                .foregroundStyle(LimeTheme.ink2)
                .padding(.horizontal, 4)
            content()
        }
    }

    private func pillField<Content: View>(
        icon: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        HStack(spacing: 10) {
            Image(systemName: icon)
                .font(.system(size: 15, weight: .medium))
                .foregroundStyle(LimeTheme.ink3)
                .frame(width: 18)
                .accessibilityHidden(true)
            content()
        }
        .padding(.horizontal, 14)
        .frame(height: 50)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(LimeTheme.fieldBackground)
        )
        .overlay(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .stroke(LimeTheme.glassEdge, lineWidth: 1)
        )
    }

    private func noticeView(_ text: String) -> some View {
        HStack(alignment: .top, spacing: 8) {
            Image(systemName: "exclamationmark.triangle.fill")
                .font(.system(size: 13))
                .foregroundStyle(LimeTheme.noticeForeground)
                .padding(.top, 1)
            Text(text)
                .font(.system(size: 13, weight: .medium))
                .foregroundStyle(LimeTheme.noticeForeground)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 10)
        .padding(.vertical, 9)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(LimeTheme.noticeBackground)
        )
        .accessibilityElement(children: .combine)
        .accessibilityLabel(text)
    }

    private func errorView(message: String, hint: String?) -> some View {
        let combinedLabel = [message, hint]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: "，")
        return HStack(alignment: .top, spacing: 7) {
            Image(systemName: "exclamationmark.circle.fill")
                .font(.system(size: 13))
                .foregroundStyle(LimeTheme.danger)
                .padding(.top, 1)
            VStack(alignment: .leading, spacing: 2) {
                Text(message)
                    .font(.system(size: 13, weight: .medium))
                    .foregroundStyle(LimeTheme.danger)
                if let hint, !hint.isEmpty {
                    Text(hint)
                        .font(.system(size: 12))
                        .foregroundStyle(LimeTheme.ink2)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(combinedLabel)
    }

    private var connectButton: some View {
        Button {
            submit()
        } label: {
            HStack(spacing: 8) {
                if model.isSubmitting {
                    ProgressView()
                        .controlSize(.small)
                        .tint(LimeTheme.accentForeground)
                    Text("正在连接…")
                } else {
                    Text("连接")
                }
            }
            .font(.system(size: 15, weight: .semibold))
            .foregroundStyle(LimeTheme.accentForeground)
            .frame(maxWidth: .infinity)
            .frame(height: 46)
        }
        .buttonStyle(.glassProminent)
        .tint(LimeTheme.accent)
        .disabled(model.isSubmitting)
    }

    private var footnote: some View {
        var attributed = AttributedString("令牌在运行 ")
        var mono = AttributedString("lime serve")
        mono.font = .system(size: 11, design: .monospaced)
        attributed.append(mono)
        attributed.append(AttributedString(" 的终端输出中获取。验证通过后保存在本机钥匙串，不写入普通存储。"))
        return Text(attributed)
            .font(.system(size: 11))
            .foregroundStyle(LimeTheme.ink2)
            .lineSpacing(2)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 2)
    }

    private func submit() {
        guard !model.isSubmitting else { return }
        focusedField = nil
        Task {
            await model.submit()
        }
    }
}
