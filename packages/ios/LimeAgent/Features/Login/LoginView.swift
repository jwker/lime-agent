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
            Form {
                Section {
                    hero
                        .frame(maxWidth: .infinity)
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
                }

                Section {
                    LabeledContent("服务器地址") {
                        TextField("http://192.168.1.20:8787", text: $model.serverAddress)
                            .font(.system(.body, design: .monospaced))
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .keyboardType(.URL)
                            .submitLabel(.next)
                            .focused($focusedField, equals: .serverAddress)
                            .onSubmit { focusedField = .token }
                            .disabled(model.isSubmitting)
                            .multilineTextAlignment(.trailing)
                            .accessibilityLabel("服务器地址")
                    }

                    LabeledContent("访问令牌") {
                        HStack(spacing: 8) {
                            Group {
                                if revealsToken {
                                    TextField("访问令牌", text: $model.token)
                                } else {
                                    SecureField("访问令牌", text: $model.token)
                                }
                            }
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                            .submitLabel(.go)
                            .focused($focusedField, equals: .token)
                            .onSubmit { submit() }
                            .disabled(model.isSubmitting)
                            .multilineTextAlignment(.trailing)
                            .accessibilityLabel("访问令牌")

                            Button {
                                revealsToken.toggle()
                            } label: {
                                Image(systemName: revealsToken ? "eye.slash" : "eye")
                                    .foregroundStyle(.secondary)
                            }
                            .buttonStyle(.plain)
                            .disabled(model.isSubmitting)
                            .accessibilityLabel(revealsToken ? "隐藏访问令牌" : "显示访问令牌")
                        }
                    }
                } header: {
                    Text("连接服务器")
                } footer: {
                    VStack(alignment: .leading, spacing: 6) {
                        if let notice = model.noticeMessage {
                            Label(notice, systemImage: "exclamationmark.triangle.fill")
                                .foregroundStyle(LimeTheme.noticeForeground)
                                .fixedSize(horizontal: false, vertical: true)
                                .accessibilityLabel(notice)
                        }

                        if let errorMessage = model.errorMessage {
                            let combinedLabel = [errorMessage, model.errorHint]
                                .compactMap { $0 }
                                .filter { !$0.isEmpty }
                                .joined(separator: "，")
                            VStack(alignment: .leading, spacing: 2) {
                                Label(errorMessage, systemImage: "exclamationmark.circle.fill")
                                    .foregroundStyle(LimeTheme.danger)
                                    .fixedSize(horizontal: false, vertical: true)
                                if let hint = model.errorHint, !hint.isEmpty {
                                    Text(hint)
                                        .fixedSize(horizontal: false, vertical: true)
                                }
                            }
                            .accessibilityElement(children: .combine)
                            .accessibilityLabel(combinedLabel)
                        }
                    }
                }

                Section {
                    connectButton
                        .listRowBackground(Color.clear)
                        .listRowInsets(EdgeInsets(top: 4, leading: 0, bottom: 4, trailing: 0))
                } footer: {
                    footnote
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
        }
        .onAppear {
            if let notice = model.noticeMessage {
                LimeAccessibility.announce(notice)
            }
        }
        .onChange(of: model.noticeMessage) { _, notice in
            if let notice, !notice.isEmpty {
                LimeAccessibility.announce(notice)
            }
        }
        .onChange(of: model.errorMessage) { _, error in
            guard let error, !error.isEmpty else { return }
            let hint = model.errorHint ?? ""
            LimeAccessibility.announce(hint.isEmpty ? "连接失败：\(error)" : "连接失败：\(error)，\(hint)")
        }
        .onChange(of: model.isSubmitting) { _, submitting in
            if submitting {
                LimeAccessibility.announce("正在连接服务器")
            }
        }
    }

    private var hero: some View {
        VStack(spacing: 0) {
            LimeBrandBadge(size: 64)
            Text("Lime Agent")
                .font(.title.bold())
                .tracking(-0.78)
                .foregroundStyle(LimeTheme.ink)
                .padding(.top, 15)
            Text("连接你的本地 Agent 服务")
                .font(.subheadline)
                .foregroundStyle(LimeTheme.ink2)
                .padding(.top, 5)
        }
    }

    private var connectButton: some View {
        Button {
            submit()
        } label: {
            HStack(spacing: 8) {
                if model.isSubmitting {
                    ProgressView()
                        .controlSize(.small)
                        .accessibilityHidden(true)
                    Text("正在连接…")
                } else {
                    Text("连接")
                }
            }
            .font(.body.weight(.semibold))
            .frame(maxWidth: .infinity)
        }
        .buttonStyle(.glassProminent)
        .tint(LimeTheme.accent)
        .disabled(model.isSubmitting)
        .accessibilityLabel(model.isSubmitting ? "正在连接服务器" : "连接")
        .accessibilityHint("使用输入的服务器地址和访问令牌登录")
    }

    private var footnote: some View {
        var attributed = AttributedString("令牌在运行 ")
        var mono = AttributedString("lime serve")
        mono.font = .system(size: 11, design: .monospaced)
        attributed.append(mono)
        attributed.append(AttributedString(" 的终端输出中获取。验证通过后保存在本机钥匙串，不写入普通存储。"))
        return Text(attributed)
            .foregroundStyle(LimeTheme.ink2)
            .lineSpacing(2)
    }

    private func submit() {
        guard !model.isSubmitting else { return }
        focusedField = nil
        Task {
            await model.submit()
        }
    }
}
