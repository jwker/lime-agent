import SwiftUI

struct AgentFormView: View {
    let home: HomeModel
    @State private var form: AgentFormModel
    @State private var isIconPickerPresented = false
    @State private var isModelPickerPresented = false
    @FocusState private var isModelFieldFocused: Bool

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
        .sheet(isPresented: $isModelPickerPresented) {
            AgentModelPickerSheet(form: form)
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
        ProgressView("正在加载表单配置…")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载表单配置", systemImage: "exclamationmark.triangle")
        } description: {
            Text(
                [failure.message, failure.hint]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty }
                    .joined(separator: "\n")
            )
        } actions: {
            Button("重试") {
                home.launch { await form.load() }
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var formContent: some View {
        Form {
            if form.submitError != nil || form.syncWarning != nil {
                noticeSection
            }
            basicSection
            promptSection
            builtinToolsSection
            customToolsSection
            if form.isEditing {
                pathsSections
            }
            advancedSection
        }
        .scrollContentBackground(.hidden)
        .scrollDismissesKeyboard(.interactively)
        .disabled(form.submitting)
    }

    private var noticeSection: some View {
        Section {
            if let failure = form.submitError {
                VStack(alignment: .leading, spacing: 4) {
                    Text(failure.message)
                        .font(.subheadline)
                        .foregroundStyle(LimeTheme.danger)
                        .fixedSize(horizontal: false, vertical: true)
                    if let hint = failure.hint, !hint.isEmpty {
                        Text(hint)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .accessibilityElement(children: .combine)
            }
            if let warning = form.syncWarning {
                syncWarningView(warning)
            }
        }
    }

    private func syncWarningView(_ failure: LoadFailure) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Label("配置已保存，但同步失败", systemImage: "exclamationmark.triangle.fill")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(LimeTheme.noticeForeground)
            Text(failure.message)
                .font(.footnote)
                .foregroundStyle(LimeTheme.noticeForeground)
                .fixedSize(horizontal: false, vertical: true)
            if let hint = failure.hint, !hint.isEmpty {
                Text(hint)
                    .font(.footnote)
                    .foregroundStyle(LimeTheme.noticeForeground)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    // MARK: - Basic

    private var basicSection: some View {
        Section {
            agentIdField
            LabeledContent("名称") {
                TextField("例如 研究助理", text: nameBinding)
                    .multilineTextAlignment(.trailing)
                    .accessibilityLabel("名称")
            }
            LabeledContent("描述") {
                TextField("这个 Agent 负责什么", text: descriptionBinding)
                    .multilineTextAlignment(.trailing)
                    .accessibilityLabel("描述")
            }
            iconField
            modelField
            picker(
                "思考强度",
                options: pickerOptions(form.thinkingLevels, including: form.thinking),
                selection: thinkingBinding
            )
        } header: {
            Text("基础")
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                if let error = form.idError {
                    Text(error)
                        .foregroundStyle(LimeTheme.danger)
                } else {
                    Text(form.isEditing ? "Agent ID 创建后不可修改。" : "Agent ID 使用小写字母、数字和连字符，创建后不可修改。")
                }
                if let error = form.iconError {
                    Text(error)
                        .foregroundStyle(LimeTheme.danger)
                } else {
                    Text("默认 🤖，点击选择分组预设或自定义单个 Emoji。")
                }
                if let error = form.modelError {
                    Text(error)
                        .foregroundStyle(LimeTheme.danger)
                }
            }
            .font(.footnote)
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    @ViewBuilder
    private var agentIdField: some View {
        if form.isEditing {
            LabeledContent("Agent ID") {
                Text(form.agentId)
                    .font(.system(.body, design: .monospaced))
                    .foregroundStyle(.secondary)
                    .textSelection(.enabled)
                    .accessibilityLabel("Agent ID")
            }
        } else {
            LabeledContent("Agent ID") {
                TextField("小写字母、数字和连字符", text: agentIdBinding)
                    .font(.system(.body, design: .monospaced))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .multilineTextAlignment(.trailing)
                    .accessibilityLabel("Agent ID")
            }
        }
    }

    private var iconField: some View {
        Button {
            isIconPickerPresented = true
        } label: {
            HStack(spacing: 8) {
                Text("图标")
                    .foregroundStyle(LimeTheme.ink)
                Spacer(minLength: 8)
                AgentAvatarView(
                    agentId: form.previewAgentId,
                    icon: form.icon,
                    size: 36
                )
                Image(systemName: "chevron.right")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(LimeTheme.ink3)
                    .accessibilityHidden(true)
            }
            .frame(minHeight: 36)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("选择 Agent 图标")
        .accessibilityValue("当前图标：\(form.icon)")
        .accessibilityHint("打开预设和自定义 Emoji 选择面板")
    }

    private var modelField: some View {
        HStack(spacing: 8) {
            Text("模型")
                .foregroundStyle(LimeTheme.ink)
            TextField("provider/modelId", text: modelBinding)
                .font(.system(.body, design: .monospaced))
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .multilineTextAlignment(.trailing)
                .lineLimit(1)
                .focused($isModelFieldFocused)
                .frame(maxWidth: .infinity, alignment: .trailing)
                .opacity(isModelFieldFocused ? 1 : 0)
                .overlay(alignment: .trailing) {
                    if !isModelFieldFocused {
                        Text(form.model.isEmpty ? "provider/modelId" : form.model)
                            .font(.system(.body, design: .monospaced))
                            .foregroundStyle(
                                form.model.isEmpty ? LimeTheme.ink3 : LimeTheme.ink
                            )
                            .lineLimit(1)
                            .truncationMode(.tail)
                            .allowsHitTesting(false)
                    }
                }
                .accessibilityLabel("模型")
            Button {
                isModelPickerPresented = true
            } label: {
                Image(systemName: "list.bullet")
                    .font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(LimeTheme.ink)
                    .frame(width: 34, height: 34)
                    .background(
                        LimeTheme.chipBackground,
                        in: RoundedRectangle(cornerRadius: LimeRadius.chip, style: .continuous)
                    )
                    .contentShape(
                        RoundedRectangle(cornerRadius: LimeRadius.chip, style: .continuous)
                    )
            }
            .buttonStyle(.plain)
            .accessibilityLabel("选择模型")
            .accessibilityHint("打开模型列表，查看上下文和输出能力并选择")
        }
        .frame(minHeight: 36)
    }

    // MARK: - Prompt

    private var promptSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 6) {
                Text("系统提示词")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(LimeTheme.ink2)
                multilineEditor(
                    placeholder: "输入系统提示词",
                    text: promptBinding,
                    minHeight: 140,
                    accessibilityLabel: "系统提示词"
                )
            }
            picker(
                "Prompt 模式",
                options: pickerOptions(form.promptModes, including: form.promptMode),
                selection: promptModeBinding
            )
        } header: {
            Text("提示词")
        } footer: {
            if let error = form.promptError {
                Text(error)
                    .foregroundStyle(LimeTheme.danger)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text("Prompt 模式为 append 时追加在基础提示词之后；replace 时替换基础提示词。")
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    // MARK: - Tools

    private var builtinToolsSection: some View {
        Section {
            if form.builtinTools.isEmpty {
                Text("无内置工具。")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(form.builtinTools, id: \.self) { tool in
                    Toggle(isOn: builtinToolBinding(tool)) {
                        Text(tool)
                            .font(.system(.body, design: .monospaced))
                    }
                }
            }
        } header: {
            Text("内置工具")
        } footer: {
            Text("内置工具可多选；其他名称作为自定义工具添加。")
        }
    }

    private var customToolsSection: some View {
        Section {
            if form.customTools.isEmpty {
                Text("暂无自定义工具。")
                    .foregroundStyle(.secondary)
            } else {
                ForEach(form.customTools, id: \.self) { tool in
                    HStack(spacing: 8) {
                        Text(tool)
                            .font(.system(.body, design: .monospaced))
                            .fixedSize(horizontal: false, vertical: true)
                        Spacer(minLength: 8)
                        Button("移除", role: .destructive) {
                            form.removeCustomTool(tool)
                        }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("移除自定义工具 \(tool)")
                    }
                }
            }
            HStack(spacing: 8) {
                TextField("工具名称", text: customToolInputBinding)
                    .font(.system(.body, design: .monospaced))
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .accessibilityLabel("自定义工具")
                Button("添加") {
                    form.addCustomTool()
                }
                .buttonStyle(.glass)
                .controlSize(.small)
                .accessibilityLabel("添加自定义工具")
            }
        } header: {
            Text("自定义工具")
        }
    }

    // MARK: - Paths

    @ViewBuilder
    private var pathsSections: some View {
        pathSection(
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
        pathSection(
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

    private func pathSection(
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
        Section {
            if values.isEmpty {
                Text(emptyText)
                    .foregroundStyle(.secondary)
            } else {
                ForEach(Array(values.enumerated()), id: \.offset) { index, _ in
                    HStack(spacing: 8) {
                        TextField(
                            placeholder,
                            text: Binding(
                                get: { index < values.count ? values[index] : "" },
                                set: { setValue(index, $0) }
                            )
                        )
                        .font(.system(.body, design: .monospaced))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .accessibilityLabel(title)
                        Button("移除", role: .destructive) {
                            onRemove(index)
                        }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("移除\(title)")
                    }
                }
            }
            Button {
                onAdd()
            } label: {
                Label(addTitle, systemImage: "plus")
            }
            .disabled(form.submitting)
        } header: {
            Text(title)
        } footer: {
            Text(hint)
        }
    }

    // MARK: - Advanced

    private var advancedSection: some View {
        Section {
            picker(
                "类型",
                options: pickerOptions(form.kinds, including: form.kind),
                selection: kindBinding
            )
            picker(
                "运行方式",
                options: pickerOptions(form.runtimes, including: form.runtime),
                selection: runtimeBinding
            )
            VStack(alignment: .leading, spacing: 6) {
                Text("输入 Schema")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(LimeTheme.ink2)
                multilineEditor(
                    placeholder: "{\"type\":\"object\"}",
                    text: inputSchemaBinding,
                    minHeight: 110,
                    accessibilityLabel: "输入 Schema"
                )
            }
            VStack(alignment: .leading, spacing: 6) {
                Text("输出 Schema")
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(LimeTheme.ink2)
                multilineEditor(
                    placeholder: "{\"type\":\"object\"}",
                    text: outputSchemaBinding,
                    minHeight: 110,
                    accessibilityLabel: "输出 Schema"
                )
            }
        } header: {
            Text("高级")
        } footer: {
            VStack(alignment: .leading, spacing: 4) {
                if let error = form.inputSchemaError {
                    Text(error)
                        .foregroundStyle(LimeTheme.danger)
                }
                if let error = form.outputSchemaError {
                    Text(error)
                        .foregroundStyle(LimeTheme.danger)
                }
                if form.inputSchemaError == nil && form.outputSchemaError == nil {
                    Text(schemaHint)
                }
            }
            .fixedSize(horizontal: false, vertical: true)
        }
    }

    private var schemaHint: String {
        if form.isEditing {
            return "留空表示清除 Schema（提交 null）；非空必须是 JSON 对象。"
        }
        return "留空表示不设置；非空必须是 JSON 对象。"
    }

    // MARK: - Building blocks

    private func multilineEditor(
        placeholder: String,
        text: Binding<String>,
        minHeight: CGFloat,
        accessibilityLabel: String
    ) -> some View {
        ZStack(alignment: .topLeading) {
            if text.wrappedValue.isEmpty {
                Text(placeholder)
                    .font(.system(.subheadline, design: .monospaced))
                    .foregroundStyle(LimeTheme.ink3)
                    .padding(.top, 8)
                    .padding(.leading, 5)
                    .allowsHitTesting(false)
            }
            TextEditor(text: text)
                .font(.system(.subheadline, design: .monospaced))
                .scrollContentBackground(.hidden)
                .frame(minHeight: minHeight)
                .accessibilityLabel(accessibilityLabel)
        }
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
        .accessibilityLabel(label)
    }

    private func pickerOptions(_ options: [String], including value: String) -> [String] {
        guard !value.isEmpty, !options.contains(value) else { return options }
        return options + [value]
    }

    private func builtinToolBinding(_ tool: String) -> Binding<Bool> {
        Binding(
            get: { form.selectedTools.contains(tool) },
            set: { isOn in
                if form.selectedTools.contains(tool) != isOn {
                    form.toggleBuiltinTool(tool)
                }
            }
        )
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
                Form {
                    previewSection
                    presetsSections
                    customSection
                }
                .scrollContentBackground(.hidden)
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

    private var previewSection: some View {
        Section {
            HStack(alignment: .center, spacing: 12) {
                AgentAvatarView(
                    agentId: form.previewAgentId,
                    icon: form.icon,
                    size: 52
                )
                VStack(alignment: .leading, spacing: 2) {
                    Text("当前图标：\(form.icon)")
                        .font(.headline)
                        .fixedSize(horizontal: false, vertical: true)
                    Text("选择预设或输入一个 Emoji，预览会立即更新。")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .padding(.vertical, 4)
            .accessibilityElement(children: .combine)
        }
    }

    @ViewBuilder
    private var presetsSections: some View {
        ForEach(AgentIcon.presetGroups) { group in
            Section(group.label) {
                LazyVGrid(columns: gridColumns, spacing: 8) {
                    ForEach(group.icons, id: \.self) { emoji in
                        presetButton(emoji, groupLabel: group.label)
                    }
                }
                .padding(.vertical, 2)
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
                    isSelected
                        ? LimeTheme.chipBackground
                        : Color.clear,
                    in: RoundedRectangle(cornerRadius: LimeRadius.field, style: .continuous)
                )
                .overlay(
                    RoundedRectangle(cornerRadius: LimeRadius.field, style: .continuous)
                        .stroke(isSelected ? LimeTheme.accent : Color.clear, lineWidth: 2)
                )
                .contentShape(
                    RoundedRectangle(cornerRadius: LimeRadius.field, style: .continuous)
                )
        }
        .buttonStyle(.plain)
        .accessibilityLabel("\(groupLabel)：\(emoji)")
        .accessibilityValue(isSelected ? "已选中" : "未选中")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private var customSection: some View {
        Section {
            TextField("输入或粘贴单个 Emoji", text: customIconBinding)
                .textInputAutocapitalization(.never)
                .autocorrectionDisabled()
                .keyboardType(.default)
                .submitLabel(.done)
                .accessibilityLabel("自定义图标（单个 Emoji）")
        } header: {
            Text("自定义 Emoji")
        } footer: {
            if let error = form.iconError {
                Text(error)
                    .foregroundStyle(LimeTheme.danger)
                    .fixedSize(horizontal: false, vertical: true)
            } else {
                Text("支持组合 Emoji、国旗和肤色修饰，只能输入一个 Emoji。")
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }
}

private struct AgentModelPickerSheet: View {
    let form: AgentFormModel
    @Environment(\.dismiss) private var dismiss
    @State private var query = ""

    private struct ProviderGroup: Identifiable {
        let provider: String
        let models: [ModelOption]

        var id: String { provider }
    }

    private var filteredModels: [ModelOption] {
        let keyword = query.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !keyword.isEmpty else { return form.modelList }
        return form.modelList.filter {
            $0.provider.localizedCaseInsensitiveContains(keyword)
                || $0.model.localizedCaseInsensitiveContains(keyword)
        }
    }

    private var groups: [ProviderGroup] {
        var order: [String] = []
        var buckets: [String: [ModelOption]] = [:]
        for option in filteredModels {
            if buckets[option.provider] == nil {
                order.append(option.provider)
            }
            buckets[option.provider, default: []].append(option)
        }
        return order.map { ProviderGroup(provider: $0, models: buckets[$0] ?? []) }
    }

    var body: some View {
        NavigationStack {
            ZStack {
                LimeAmbientBackground()
                content
            }
            .navigationTitle("选择模型")
            .navigationBarTitleDisplayMode(.inline)
            .toolbarBackground(.hidden, for: .navigationBar)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") {
                        dismiss()
                    }
                    .accessibilityLabel("完成选择模型")
                }
            }
            .searchable(
                text: $query,
                placement: .navigationBarDrawer(displayMode: .always),
                prompt: "搜索模型或 Provider"
            )
            .task { await form.loadModels() }
        }
    }

    @ViewBuilder
    private var content: some View {
        if form.modelListLoading && form.modelList.isEmpty {
            ProgressView("正在加载模型列表…")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if let failure = form.modelListError, form.modelList.isEmpty {
            ContentUnavailableView {
                Label("无法加载模型列表", systemImage: "exclamationmark.triangle")
            } description: {
                Text(
                    [failure.message, failure.hint]
                        .compactMap { $0 }
                        .filter { !$0.isEmpty }
                        .joined(separator: "\n")
                )
            } actions: {
                Button("重试") {
                    Task { await form.loadModels() }
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else if groups.isEmpty {
            ContentUnavailableView {
                Label("没有匹配的模型", systemImage: "magnifyingglass")
            } description: {
                Text(query.isEmpty ? "当前没有可用模型。" : "换个关键词试试，或返回手动输入模型。")
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        } else {
            Form {
                ForEach(groups) { group in
                    Section {
                        ForEach(group.models) { option in
                            modelRow(option)
                        }
                    } header: {
                        HStack {
                            Text(group.provider)
                            Spacer()
                            Text("\(group.models.count)")
                                .foregroundStyle(LimeTheme.ink3)
                        }
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .scrollDismissesKeyboard(.interactively)
        }
    }

    private func modelRow(_ option: ModelOption) -> some View {
        let isSelected = form.model == option.id
        return Button {
            form.selectModel(option)
            dismiss()
        } label: {
            HStack(alignment: .center, spacing: 12) {
                VStack(alignment: .leading, spacing: 5) {
                    Text(option.model)
                        .font(.system(.body, design: .monospaced).weight(.medium))
                        .foregroundStyle(LimeTheme.ink)
                        .multilineTextAlignment(.leading)
                        .lineLimit(1)
                        .truncationMode(.tail)
                    Text("上下文 \(option.context) · 最大输出 \(option.maxOut)")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                    if option.supportsThinking || option.supportsImages {
                        HStack(spacing: 6) {
                            if option.supportsThinking {
                                capabilityBadge("思考", systemImage: "brain")
                            }
                            if option.supportsImages {
                                capabilityBadge("图像", systemImage: "photo")
                            }
                        }
                    }
                }
                Spacer(minLength: 8)
                if isSelected {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.title3)
                        .foregroundStyle(LimeTheme.accent)
                        .accessibilityHidden(true)
                }
            }
            .padding(.vertical, 2)
            .frame(minHeight: 44)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(accessibilityLabel(for: option))
        .accessibilityAddTraits(isSelected ? .isSelected : [])
    }

    private func capabilityBadge(_ title: String, systemImage: String) -> some View {
        Label(title, systemImage: systemImage)
            .font(.caption2.weight(.medium))
            .foregroundStyle(LimeTheme.ink2)
            .padding(.horizontal, 7)
            .padding(.vertical, 3)
            .background(LimeTheme.chipBackground, in: Capsule())
    }

    private func accessibilityLabel(for option: ModelOption) -> String {
        var parts = [
            option.id,
            "上下文 \(option.context)",
            "最大输出 \(option.maxOut)",
        ]
        if option.supportsThinking { parts.append("支持思考") }
        if option.supportsImages { parts.append("支持图像") }
        return parts.joined(separator: "，")
    }
}
