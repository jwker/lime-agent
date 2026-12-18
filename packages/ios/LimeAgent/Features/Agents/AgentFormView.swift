import SwiftUI

struct AgentFormView: View {
    let home: HomeModel
    @State private var form: AgentFormModel
    @State private var isIconPickerPresented = false
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    init(mode: AgentFormMode, home: HomeModel) {
        self.home = home
        _form = State(initialValue: home.makeAgentFormModel(mode: mode))
    }

    var body: some View {
        ZStack {
            LimeAmbientBackground()
            content
        }
        .navigationTitle(form.isEditing ? "编辑 Agent" : "新建 Agent")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button("取消") {
                    home.cancelAgentForm()
                }
                .disabled(form.submitting)
                .accessibilityLabel("取消")
            }
            ToolbarItem(placement: .topBarTrailing) {
                if form.loadState == .ready {
                    Button {
                        home.launch { await form.submit() }
                    } label: {
                        HStack(spacing: 5) {
                            if form.submitting {
                                ProgressView()
                                    .controlSize(.mini)
                                    .accessibilityHidden(true)
                            }
                            Text(submitTitle)
                        }
                        .limeFont(14, weight: .semibold)
                        .foregroundStyle(LimeTheme.accentForeground)
                        .padding(.horizontal, 8)
                        .padding(.vertical, 5)
                        .frame(minHeight: 32)
                    }
                    .buttonStyle(.glassProminent)
                    .tint(LimeTheme.accent)
                    .disabled(form.submitting)
                    .accessibilityLabel(submitAccessibilityLabel)
                }
            }
        }
        .background(InteractivePopGestureEnabler(isEnabled: !form.submitting))
        .task { await form.load() }
        .sheet(isPresented: $isIconPickerPresented) {
            AgentIconPickerSheet(form: form)
                .presentationDragIndicator(.visible)
                .presentationDetents([.large])
        }
    }

    private var submitTitle: String {
        if form.submitting {
            return form.isEditing ? "正在保存…" : "正在创建…"
        }
        return "保存"
    }

    private var submitAccessibilityLabel: String {
        if form.submitting {
            return form.isEditing ? "正在保存 Agent" : "正在创建 Agent"
        }
        return "保存"
    }

    @ViewBuilder
    private var content: some View {
        switch form.loadState {
        case .loading:
            loadingView
        case .failed(let failure):
            failedView(failure)
        case .ready:
            formContent
        }
    }

    private var loadingView: some View {
        VStack(spacing: 10) {
            ProgressView()
            Text("正在加载表单配置…")
                .limeFont(13)
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("正在加载表单配置")
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ScrollView {
            LoadFailureCard(
                failure: failure,
                onRetry: { home.launch { await form.load() } }
            )
        }
    }

    private var formContent: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                Text(introText)
                    .limeFont(13)
                    .foregroundStyle(LimeTheme.ink2)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)

                basicSection
                promptSection
                toolsSection
                if form.isEditing {
                    pathsSection
                }
                advancedSection
            }
            .limeReadableWidth(LimeLayout.formMaxWidth)
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 32)
            .disabled(form.submitting)
        }
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .top, spacing: 0) {
            if form.submitError != nil || form.syncWarning != nil {
                noticeBar
            }
        }
    }

    private var noticeBar: some View {
        VStack(spacing: 8) {
            if let failure = form.submitError {
                AgentActionErrorView(failure: failure)
            }
            if let warning = form.syncWarning {
                syncWarningView(warning)
            }
        }
        .limeReadableWidth(LimeLayout.formMaxWidth)
        .padding(.horizontal, 16)
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity)
        .background(LimeTheme.background.opacity(0.94))
    }

    private var introText: String {
        if form.isEditing {
            return "修改配置后保存，核心层会写入 agent.json 并同步生成配置。"
        }
        return "填写配置后创建新的 Agent。"
    }

    // MARK: - Basic

    private var basicSection: some View {
        AgentSectionCard("基础") {
            VStack(alignment: .leading, spacing: 12) {
                agentIdField
                labeledField("名称") {
                    formTextField("例如 研究助理", text: nameBinding, accessibilityLabel: "名称")
                }
                labeledField("描述") {
                    formTextField("这个 Agent 负责什么", text: descriptionBinding, accessibilityLabel: "描述")
                }
                iconField
                labeledField("模型") {
                    VStack(alignment: .leading, spacing: 8) {
                        if stacksFormControls {
                            VStack(alignment: .leading, spacing: 8) {
                                modelTextField
                                listModelsButton
                            }
                        } else {
                            HStack(spacing: 10) {
                                modelTextField
                                listModelsButton
                                    .fixedSize(horizontal: true, vertical: false)
                            }
                        }

                        if let error = form.modelError {
                            fieldErrorText(error)
                        }
                        modelListStatus
                    }
                }
                pickerRow(
                    "思考强度",
                    options: pickerOptions(form.thinkingLevels, including: form.thinking),
                    selection: thinkingBinding
                )
            }
        }
    }

    private var iconField: some View {
        labeledField("图标") {
            VStack(alignment: .leading, spacing: 6) {
                Button {
                    isIconPickerPresented = true
                } label: {
                    iconFieldLabel
                        .background(inputBackground())
                        .overlay(inputBorder(isError: form.iconError != nil))
                        .contentShape(
                            RoundedRectangle(cornerRadius: 12, style: .continuous)
                        )
                }
                .buttonStyle(.plain)
                .accessibilityLabel("选择 Agent 图标")
                .accessibilityValue("当前图标：\(form.icon)")
                .accessibilityHint("打开预设和自定义 Emoji 选择面板")

                if let error = form.iconError {
                    fieldErrorText(error)
                } else {
                    hintText("默认 🤖，点击选择分组预设或自定义单个 Emoji。")
                }
            }
        }
    }

    @ViewBuilder
    private var iconFieldLabel: some View {
        if dynamicTypeSize.isAccessibilitySize {
            VStack(alignment: .leading, spacing: 8) {
                AgentAvatarView(
                    agentId: form.previewAgentId,
                    icon: form.icon,
                    size: 44
                )
                iconFieldTexts
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 10)
            .frame(maxWidth: .infinity, alignment: .leading)
        } else {
            HStack(spacing: 12) {
                AgentAvatarView(
                    agentId: form.previewAgentId,
                    icon: form.icon,
                    size: 44
                )
                iconFieldTexts
                Image(systemName: "chevron.right")
                    .limeFont(12, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink3)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity, minHeight: 60, alignment: .leading)
        }
    }

    private var iconFieldTexts: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("当前图标：\(form.icon)")
                .limeFont(13.5, weight: .semibold)
                .foregroundStyle(LimeTheme.ink)
                .fixedSize(horizontal: false, vertical: true)
            Text("选择预设或自定义 Emoji")
                .limeFont(12)
                .foregroundStyle(LimeTheme.ink2)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    @ViewBuilder
    private var agentIdField: some View {
        VStack(alignment: .leading, spacing: 6) {
            fieldLabel("Agent ID")
            if form.isEditing {
                Text(form.agentId)
                    .limeFont(14, design: .monospaced)
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 8)
                    .frame(minHeight: 44)
                    .background(inputBackground())
                    .overlay(inputBorder(isError: false))
                    .accessibilityLabel("Agent ID")
                    .textSelection(.enabled)
                hintText("创建后不可修改。")
            } else {
                formTextField(
                    "小写字母、数字和连字符",
                    text: agentIdBinding,
                    isError: form.idError != nil,
                    codeStyle: true,
                    accessibilityLabel: "Agent ID"
                )
                if let error = form.idError {
                    fieldErrorText(error)
                } else {
                    hintText("小写字母、数字和连字符，创建后不可修改。")
                }
            }
        }
    }

    @ViewBuilder
    private var modelListStatus: some View {
        if form.modelListLoading {
            HStack(spacing: 8) {
                ProgressView()
                    .controlSize(.small)
                Text("正在加载模型列表…")
                    .limeFont(12)
                    .foregroundStyle(LimeTheme.ink2)
            }
        } else if let failure = form.modelListError {
            AgentActionErrorView(failure: failure)
        }
        if let output = form.modelListOutput, !output.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("模型列表")
                    .limeFont(12, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink2)
                Text(output)
                    .limeFont(12, design: .monospaced)
                    .foregroundStyle(LimeTheme.codeForeground)
                    .lineSpacing(3)
                    .fixedSize(horizontal: false, vertical: true)
                    .textSelection(.enabled)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .padding(12)
                    .background(
                        RoundedRectangle(cornerRadius: 12, style: .continuous)
                            .fill(LimeTheme.codeBackground)
                    )
            }
        }
    }

    private var stacksFormControls: Bool {
        dynamicTypeSize.isAccessibilitySize || dynamicTypeSize == .xxxLarge
    }

    private var modelTextField: some View {
        formTextField(
            "provider/modelId",
            text: modelBinding,
            isError: form.modelError != nil,
            codeStyle: true,
            accessibilityLabel: "模型"
        )
    }

    private var listModelsButton: some View {
        Button {
            home.launch { await form.loadModels() }
        } label: {
            Text(form.modelListLoading ? "正在加载…" : "列出模型")
                .limeFont(13, weight: .semibold)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
        }
        .buttonStyle(.glass)
        .tint(LimeTheme.ink)
        .disabled(form.modelListLoading)
        .accessibilityLabel(form.modelListLoading ? "正在加载模型列表" : "列出模型")
    }

    // MARK: - Prompt

    private var promptSection: some View {
        AgentSectionCard("提示词") {
            VStack(alignment: .leading, spacing: 12) {
                labeledField("系统提示词") {
                    VStack(alignment: .leading, spacing: 6) {
                        multilineEditor(
                            placeholder: "输入系统提示词",
                            text: promptBinding,
                            minHeight: 140,
                            isError: form.promptError != nil,
                            accessibilityLabel: "系统提示词"
                        )
                        if let error = form.promptError {
                            fieldErrorText(error)
                        } else {
                            hintText("Prompt 模式为 append 时追加在基础提示词之后；replace 时替换基础提示词。")
                        }
                    }
                }
                pickerRow(
                    "Prompt 模式",
                    options: pickerOptions(form.promptModes, including: form.promptMode),
                    selection: promptModeBinding
                )
            }
        }
    }

    // MARK: - Tools

    private var toolsSection: some View {
        AgentSectionCard("工具") {
            VStack(alignment: .leading, spacing: 12) {
                VStack(alignment: .leading, spacing: 6) {
                    fieldLabel("内置工具")
                    if form.builtinTools.isEmpty {
                        hintText("无内置工具。")
                    } else {
                        VStack(spacing: 6) {
                            ForEach(form.builtinTools, id: \.self) { tool in
                                builtinToolRow(tool)
                            }
                        }
                    }
                }

                VStack(alignment: .leading, spacing: 8) {
                    fieldLabel("自定义工具")
                    if form.customTools.isEmpty {
                        hintText("暂无自定义工具。")
                    } else {
                        VStack(spacing: 6) {
                            ForEach(form.customTools, id: \.self) { tool in
                                customToolRow(tool)
                            }
                        }
                    }
                    if stacksFormControls {
                        VStack(alignment: .leading, spacing: 8) {
                            customToolField
                            addCustomToolButton
                        }
                    } else {
                        HStack(spacing: 10) {
                            customToolField
                            addCustomToolButton
                                .fixedSize(horizontal: true, vertical: false)
                        }
                    }
                    hintText("内置工具可多选；其他名称作为自定义工具添加。")
                }
            }
        }
    }

    private var customToolField: some View {
        formTextField(
            "工具名称",
            text: customToolInputBinding,
            codeStyle: true,
            accessibilityLabel: "自定义工具"
        )
    }

    private var addCustomToolButton: some View {
        Button {
            form.addCustomTool()
        } label: {
            Text("添加")
                .limeFont(13, weight: .semibold)
                .multilineTextAlignment(.center)
                .padding(.horizontal, 14)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
        }
        .buttonStyle(.glass)
        .tint(LimeTheme.ink)
        .accessibilityLabel("添加自定义工具")
    }

    private func builtinToolRow(_ tool: String) -> some View {
        let selected = form.selectedTools.contains(tool)
        return Button {
            form.toggleBuiltinTool(tool)
        } label: {
            HStack(spacing: 10) {
                Image(systemName: selected ? "checkmark.square.fill" : "square")
                    .limeFont(16)
                    .foregroundStyle(selected ? LimeTheme.accent : LimeTheme.ink3)
                Text(tool)
                    .limeFont(13, design: .monospaced)
                    .foregroundStyle(LimeTheme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .frame(minHeight: 40)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: 12, style: .continuous)
                    .fill(selected ? LimeTheme.chipBackground : LimeTheme.fieldBackground)
            )
        }
        .buttonStyle(.plain)
        .accessibilityLabel(tool)
        .accessibilityValue(selected ? "已选中" : "未选中")
    }

    private func customToolRow(_ tool: String) -> some View {
        HStack(spacing: 10) {
            Image(systemName: "wrench.and.screwdriver")
                .limeFont(13)
                .foregroundStyle(LimeTheme.ink3)
            Text(tool)
                .limeFont(13, design: .monospaced)
                .foregroundStyle(LimeTheme.ink)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            Button {
                form.removeCustomTool(tool)
            } label: {
                Text("移除")
                    .limeFont(12.5, weight: .semibold)
                    .foregroundStyle(LimeTheme.danger)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("移除自定义工具 \(tool)")
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 40)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 12, style: .continuous)
                .fill(LimeTheme.fieldBackground)
        )
    }

    // MARK: - Paths

    private var pathsSection: some View {
        AgentSectionCard("扩展与技能") {
            VStack(alignment: .leading, spacing: 14) {
                pathEditor(
                    title: "扩展路径",
                    placeholder: "extensions/tool.ts",
                    emptyText: "暂无扩展路径。",
                    addTitle: "添加扩展",
                    hint: "相对 Agent 目录，位于 extensions/ 目录内。",
                    values: form.extensions,
                    setValue: { index, value in
                        guard form.extensions.indices.contains(index) else { return }
                        form.extensions[index] = value
                    },
                    onAdd: { form.addExtension() },
                    onRemove: { form.removeExtension(at: $0) }
                )
                pathEditor(
                    title: "技能路径",
                    placeholder: "skills/helper/SKILL.md",
                    emptyText: "暂无技能路径。",
                    addTitle: "添加技能",
                    hint: "相对 Agent 目录，位于 skills/ 目录内。",
                    values: form.skills,
                    setValue: { index, value in
                        guard form.skills.indices.contains(index) else { return }
                        form.skills[index] = value
                    },
                    onAdd: { form.addSkill() },
                    onRemove: { form.removeSkill(at: $0) }
                )
            }
        }
    }

    private func pathEditor(
        title: String,
        placeholder: String,
        emptyText: String,
        addTitle: String,
        hint: String,
        values: [String],
        setValue: @escaping (Int, String) -> Void,
        onAdd: @escaping () -> Void,
        onRemove: @escaping (Int) -> Void
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            fieldLabel(title)
            if values.isEmpty {
                Text(emptyText)
                    .limeFont(12.5)
                    .foregroundStyle(LimeTheme.ink2)
            } else {
                VStack(spacing: 6) {
                    ForEach(Array(values.enumerated()), id: \.offset) { index, value in
                        HStack(spacing: 8) {
                            formTextField(
                                placeholder,
                                text: Binding(
                                    get: { index < values.count ? values[index] : "" },
                                    set: { setValue(index, $0) }
                                ),
                                codeStyle: true,
                                accessibilityLabel: title
                            )
                            Button {
                                onRemove(index)
                            } label: {
                                Text("移除")
                                    .limeFont(12.5, weight: .semibold)
                                    .foregroundStyle(LimeTheme.danger)
                                    .padding(.horizontal, 4)
                                    .padding(.vertical, 8)
                                    .frame(minHeight: 44)
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel("移除\(title)")
                        }
                    }
                }
            }
            Button {
                onAdd()
            } label: {
                Label(addTitle, systemImage: "plus")
                    .limeFont(13, weight: .semibold)
                    .multilineTextAlignment(.center)
                    .padding(.vertical, 8)
                    .frame(maxWidth: .infinity)
                    .frame(minHeight: 40)
            }
            .buttonStyle(.glass)
            .tint(LimeTheme.ink)
            .disabled(form.submitting)
            hintText(hint)
        }
    }

    // MARK: - Advanced

    private var advancedSection: some View {
        AgentSectionCard("高级") {
            VStack(alignment: .leading, spacing: 12) {
                pickerRow(
                    "类型",
                    options: pickerOptions(form.kinds, including: form.kind),
                    selection: kindBinding
                )
                pickerRow(
                    "运行方式",
                    options: pickerOptions(form.runtimes, including: form.runtime),
                    selection: runtimeBinding
                )
                labeledField("输入 Schema") {
                    VStack(alignment: .leading, spacing: 6) {
                        multilineEditor(
                            placeholder: "{\"type\":\"object\"}",
                            text: inputSchemaBinding,
                            minHeight: 110,
                            isError: form.inputSchemaError != nil,
                            accessibilityLabel: "输入 Schema"
                        )
                        if let error = form.inputSchemaError {
                            fieldErrorText(error)
                        } else {
                            hintText(schemaHint)
                        }
                    }
                }
                labeledField("输出 Schema") {
                    VStack(alignment: .leading, spacing: 6) {
                        multilineEditor(
                            placeholder: "{\"type\":\"object\"}",
                            text: outputSchemaBinding,
                            minHeight: 110,
                            isError: form.outputSchemaError != nil,
                            accessibilityLabel: "输出 Schema"
                        )
                        if let error = form.outputSchemaError {
                            fieldErrorText(error)
                        } else {
                            hintText(schemaHint)
                        }
                    }
                }
            }
        }
    }

    private var schemaHint: String {
        if form.isEditing {
            return "留空表示清除 Schema（提交 null）；非空必须是 JSON 对象。"
        }
        return "留空表示不设置；非空必须是 JSON 对象。"
    }

    // MARK: - Action bar

    private func syncWarningView(_ failure: LoadFailure) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            HStack(alignment: .top, spacing: 8) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .limeFont(13)
                    .foregroundStyle(LimeTheme.noticeForeground)
                    .padding(.top, 1)
                Text("配置已保存，但同步失败")
                    .limeFont(13.5, weight: .semibold)
                    .foregroundStyle(LimeTheme.noticeForeground)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Text(failure.message)
                .limeFont(12.5)
                .foregroundStyle(LimeTheme.noticeForeground)
                .fixedSize(horizontal: false, vertical: true)
            if let hint = failure.hint, !hint.isEmpty {
                Text(hint)
                    .limeFont(12)
                    .foregroundStyle(LimeTheme.noticeForeground)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 14, style: .continuous)
                .fill(LimeTheme.noticeBackground)
        )
        .accessibilityElement(children: .combine)
    }

    // MARK: - Building blocks

    private func labeledField<Content: View>(
        _ title: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            fieldLabel(title)
            content()
        }
    }

    private func fieldLabel(_ title: String) -> some View {
        Text(title)
            .limeFont(12, weight: .semibold)
            .foregroundStyle(LimeTheme.ink2)
    }

    private func hintText(_ text: String) -> some View {
        Text(text)
            .limeFont(12)
            .foregroundStyle(LimeTheme.ink2)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func fieldErrorText(_ message: String) -> some View {
        Text(message)
            .limeFont(12)
            .foregroundStyle(LimeTheme.danger)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func inputBackground() -> some View {
        RoundedRectangle(cornerRadius: 12, style: .continuous)
            .fill(LimeTheme.fieldBackground)
    }

    private func inputBorder(isError: Bool) -> some View {
        RoundedRectangle(cornerRadius: 12, style: .continuous)
            .stroke(isError ? LimeTheme.danger : LimeTheme.line, lineWidth: 1)
    }

    private func formTextField(
        _ placeholder: String,
        text: Binding<String>,
        isError: Bool = false,
        codeStyle: Bool = false,
        accessibilityLabel: String? = nil
    ) -> some View {
        let field = TextField(placeholder, text: text)
            .limeFont(14, design: codeStyle ? .monospaced : .default)
            .foregroundStyle(LimeTheme.ink)
            .textInputAutocapitalization(codeStyle ? .never : .sentences)
            .autocorrectionDisabled(codeStyle)
            .padding(.horizontal, 12)
            .padding(.vertical, 8)
            .frame(minHeight: 44)
            .background(inputBackground())
            .overlay(inputBorder(isError: isError))
        return Group {
            if let accessibilityLabel {
                field.accessibilityLabel(accessibilityLabel)
            } else {
                field
            }
        }
    }

    private func multilineEditor(
        placeholder: String,
        text: Binding<String>,
        minHeight: CGFloat,
        isError: Bool,
        accessibilityLabel: String
    ) -> some View {
        ZStack(alignment: .topLeading) {
            if text.wrappedValue.isEmpty {
                Text(placeholder)
                    .limeFont(13, design: .monospaced)
                    .foregroundStyle(LimeTheme.ink3)
                    .padding(.top, 10)
                    .padding(.leading, 10)
                    .allowsHitTesting(false)
            }
            TextEditor(text: text)
                .limeFont(13.5, design: .monospaced)
                .foregroundStyle(LimeTheme.ink)
                .scrollContentBackground(.hidden)
                .padding(.horizontal, 4)
                .padding(.vertical, 4)
                .frame(minHeight: minHeight)
                .accessibilityLabel(accessibilityLabel)
        }
        .background(inputBackground())
        .overlay(inputBorder(isError: isError))
    }

    private func pickerRow(
        _ label: String,
        options: [String],
        selection: Binding<String>
    ) -> some View {
        Group {
            if dynamicTypeSize.isAccessibilitySize {
                VStack(alignment: .leading, spacing: 6) {
                    labelText(label)
                    picker(label, options: options, selection: selection)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                HStack(spacing: 12) {
                    labelText(label)
                    Spacer(minLength: 8)
                    picker(label, options: options, selection: selection)
                }
            }
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 8)
        .frame(minHeight: 44)
        .background(inputBackground())
    }

    private func labelText(_ label: String) -> some View {
        Text(label)
            .limeFont(13)
            .foregroundStyle(LimeTheme.ink)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func picker(
        _ label: String,
        options: [String],
        selection: Binding<String>
    ) -> some View {
        Picker(label, selection: selection) {
            ForEach(options, id: \.self) { option in
                Text(option).tag(option)
            }
        }
        .pickerStyle(.menu)
        .labelsHidden()
        .tint(LimeTheme.ink)
        .accessibilityLabel(label)
    }

    private func pickerOptions(_ options: [String], including value: String) -> [String] {
        guard !value.isEmpty, !options.contains(value) else { return options }
        return options + [value]
    }

    // MARK: - Bindings

    private var agentIdBinding: Binding<String> {
        Binding(get: { form.agentId }, set: { form.setAgentId($0) })
    }

    private var nameBinding: Binding<String> {
        Binding(get: { form.name }, set: { form.name = $0 })
    }

    private var descriptionBinding: Binding<String> {
        Binding(get: { form.description }, set: { form.description = $0 })
    }

    private var modelBinding: Binding<String> {
        Binding(get: { form.model }, set: { form.setModel($0) })
    }

    private var thinkingBinding: Binding<String> {
        Binding(get: { form.thinking }, set: { form.thinking = $0 })
    }

    private var promptModeBinding: Binding<String> {
        Binding(get: { form.promptMode }, set: { form.promptMode = $0 })
    }

    private var promptBinding: Binding<String> {
        Binding(get: { form.prompt }, set: { form.setPrompt($0) })
    }

    private var customToolInputBinding: Binding<String> {
        Binding(get: { form.customToolInput }, set: { form.customToolInput = $0 })
    }

    private var kindBinding: Binding<String> {
        Binding(get: { form.kind }, set: { form.kind = $0 })
    }

    private var runtimeBinding: Binding<String> {
        Binding(get: { form.runtime }, set: { form.runtime = $0 })
    }

    private var inputSchemaBinding: Binding<String> {
        Binding(
            get: { form.inputSchemaText },
            set: { form.setInputSchemaText($0) }
        )
    }

    private var outputSchemaBinding: Binding<String> {
        Binding(
            get: { form.outputSchemaText },
            set: { form.setOutputSchemaText($0) }
        )
    }
}

private struct AgentIconPickerSheet: View {
    let form: AgentFormModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    private var gridColumns: [GridItem] {
        [
            GridItem(
                .adaptive(minimum: dynamicTypeSize.isAccessibilitySize ? 56 : 44),
                spacing: 8
            ),
        ]
    }

    private var customIconBinding: Binding<String> {
        Binding(
            get: { form.customIconInput },
            set: { form.setCustomIconInput($0) }
        )
    }

    var body: some View {
        NavigationStack {
            ZStack {
                LimeAmbientBackground()
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) {
                        previewHeader
                        presetsSection
                        customSection
                    }
                    .limeReadableWidth(LimeLayout.formMaxWidth)
                    .padding(.horizontal, 16)
                    .padding(.top, 8)
                    .padding(.bottom, 32)
                }
                .scrollDismissesKeyboard(.interactively)
            }
            .navigationTitle("选择 Agent 图标")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") {
                        dismiss()
                    }
                    .accessibilityLabel("完成选择图标")
                }
            }
        }
    }

    private var previewHeader: some View {
        HStack(alignment: .center, spacing: 12) {
            AgentAvatarView(
                agentId: form.previewAgentId,
                icon: form.icon,
                size: 52
            )
            VStack(alignment: .leading, spacing: 2) {
                Text("当前图标：\(form.icon)")
                    .limeFont(15, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink)
                    .fixedSize(horizontal: false, vertical: true)
                Text("选择预设或输入一个 Emoji，预览会立即更新。")
                    .limeFont(12)
                    .foregroundStyle(LimeTheme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            RoundedRectangle(cornerRadius: 16, style: .continuous)
                .fill(LimeTheme.fieldBackground)
        )
        .accessibilityElement(children: .combine)
    }

    private var presetsSection: some View {
        VStack(alignment: .leading, spacing: 14) {
            Text("预设 Emoji")
                .limeFont(12, weight: .semibold)
                .foregroundStyle(LimeTheme.ink2)
                .accessibilityAddTraits(.isHeader)

            ForEach(AgentIcon.presetGroups) { group in
                VStack(alignment: .leading, spacing: 8) {
                    Text(group.label)
                        .limeFont(12, weight: .semibold)
                        .foregroundStyle(LimeTheme.ink2)
                        .accessibilityAddTraits(.isHeader)

                    LazyVGrid(columns: gridColumns, spacing: 8) {
                        ForEach(group.icons, id: \.self) { emoji in
                            presetButton(emoji, groupLabel: group.label)
                        }
                    }
                }
            }
        }
    }

    private func presetButton(_ emoji: String, groupLabel: String) -> some View {
        let isSelected = form.icon == emoji
        return Button {
            form.selectIcon(emoji)
        } label: {
            Text(emoji)
                .font(.system(size: dynamicTypeSize.isAccessibilitySize ? 28 : 24))
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .frame(maxWidth: .infinity)
                .frame(minWidth: 44, minHeight: 44)
                .background(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(
                            isSelected
                                ? LimeTheme.chipBackground
                                : LimeTheme.fieldBackground
                        )
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(
                            isSelected ? LimeTheme.accent : LimeTheme.line,
                            lineWidth: isSelected ? 2 : 1
                        )
                )
                .contentShape(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                )
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(groupLabel)：\(emoji)")
        .accessibilityValue(isSelected ? "已选中" : "未选中")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private var customSection: some View {
        VStack(alignment: .leading, spacing: 8) {
            Text("自定义 Emoji")
                .limeFont(12, weight: .semibold)
                .foregroundStyle(LimeTheme.ink2)
                .accessibilityAddTraits(.isHeader)

            TextField("输入或粘贴单个 Emoji", text: customIconBinding)
                .limeFont(14)
                .foregroundStyle(LimeTheme.ink)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.default)
                .submitLabel(.done)
                .padding(.horizontal, 12)
                .padding(.vertical, 8)
                .frame(minHeight: 44)
                .background(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .fill(LimeTheme.fieldBackground)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: 12, style: .continuous)
                        .stroke(
                            form.iconError == nil
                                ? LimeTheme.line
                                : LimeTheme.danger,
                            lineWidth: 1
                        )
                )
                .accessibilityLabel("自定义图标（单个 Emoji）")

            if let error = form.iconError {
                Text(error)
                    .limeFont(12)
                    .foregroundStyle(LimeTheme.danger)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text("支持组合 Emoji、国旗和肤色修饰，只能输入一个 Emoji。")
                    .limeFont(12)
                    .foregroundStyle(LimeTheme.ink2)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}
