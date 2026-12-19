import Foundation
import Observation

enum AgentFormMode: Equatable, Sendable {
    case create
    case edit(agentId: String)

    var isEditing: Bool {
        if case .edit = self { return true }
        return false
    }
}

enum AgentSaveOutcome: Equatable {
    case created
    case updated(AgentDetail)
    case updatedWithSyncError
}

struct ModelOption: Identifiable, Equatable, Sendable {
    let provider: String
    let model: String
    let context: String
    let maxOut: String
    let supportsThinking: Bool
    let supportsImages: Bool

    var id: String {
        "\(provider)/\(model)"
    }
}

enum ModelListParser {
    static func parse(_ output: String) -> [ModelOption] {
        var seen = Set<String>()
        var options: [ModelOption] = []
        for rawLine in output.split(whereSeparator: \.isNewline) {
            let line = stripANSI(String(rawLine)).trimmingCharacters(in: .whitespaces)
            guard !line.isEmpty else { continue }
            let parts = line.split(whereSeparator: \.isWhitespace).map(String.init)
            guard parts.count >= 6 else { continue }
            let provider = parts[0]
            if provider == "provider" { continue }
            let count = parts.count
            let context = parts[count - 4]
            let maxOut = parts[count - 3]
            let thinking = parts[count - 2].lowercased()
            let images = parts[count - 1].lowercased()
            guard
                (thinking == "yes" || thinking == "no"),
                (images == "yes" || images == "no")
            else {
                continue
            }
            let model = parts[1..<(count - 4)].joined(separator: " ")
            let option = ModelOption(
                provider: provider,
                model: model,
                context: context,
                maxOut: maxOut,
                supportsThinking: thinking == "yes",
                supportsImages: images == "yes"
            )
            guard seen.insert(option.id).inserted else { continue }
            options.append(option)
        }
        return options
    }

    private static func stripANSI(_ value: String) -> String {
        value.replacingOccurrences(
            of: "\u{001B}\\[[0-9;]*[A-Za-z]",
            with: "",
            options: .regularExpression
        )
    }
}

enum AgentFormLoadState: Equatable {
    case loading
    case ready
    case failed(LoadFailure)
}

@MainActor
@Observable
final class AgentFormModel {
    let mode: AgentFormMode

    private(set) var loadState: AgentFormLoadState = .loading
    private(set) var meta: AgentMeta?

    private(set) var agentId = ""
    var name = ""
    var description = ""
    private(set) var icon = AgentIcon.defaultIcon
    var model = ""
    var thinking = ""
    var prompt = ""
    var promptMode = ""
    var kind = ""
    var runtime = ""
    private(set) var selectedTools: [String] = []
    private(set) var customIconInput = ""
    var customToolInput = ""
    var extensions: [String] = []
    var skills: [String] = []
    var inputSchemaText = ""
    var outputSchemaText = ""

    private(set) var idError: String?
    private(set) var iconError: String?
    private(set) var modelError: String?
    private(set) var promptError: String?
    private(set) var inputSchemaError: String?
    private(set) var outputSchemaError: String?

    private(set) var submitting = false
    private(set) var submitError: LoadFailure?
    private(set) var syncWarning: LoadFailure?

    private(set) var modelListLoading = false
    private(set) var modelList: [ModelOption] = []
    private(set) var modelListError: LoadFailure?

    private let connection: ConnectionModel
    private let onSave: (@MainActor (AgentSaveOutcome) -> Void)?
    private var customIconTouched = false
    private var loadGeneration = 0

    init(
        connection: ConnectionModel,
        mode: AgentFormMode,
        onSave: (@MainActor (AgentSaveOutcome) -> Void)? = nil
    ) {
        self.connection = connection
        self.mode = mode
        self.onSave = onSave
    }

    var isEditing: Bool {
        mode.isEditing
    }

    var previewAgentId: String {
        if isEditing { return agentId }
        let trimmed = agentId.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "new-agent" : trimmed
    }

    var builtinTools: [String] {
        meta?.builtinTools ?? []
    }

    var customTools: [String] {
        let builtins = Set(builtinTools)
        return selectedTools.filter { !builtins.contains($0) }
    }

    var thinkingLevels: [String] {
        meta?.thinkingLevels ?? []
    }

    var kinds: [String] {
        meta?.kinds ?? []
    }

    var runtimes: [String] {
        meta?.runtimes ?? []
    }

    var promptModes: [String] {
        meta?.promptModes ?? []
    }

    func load() async {
        loadGeneration += 1
        let generation = loadGeneration
        loadState = .loading
        submitError = nil
        syncWarning = nil
        do {
            guard let client = connection.makeClient() else {
                guard generation == loadGeneration else { return }
                loadState = .failed(LoadFailure(.network))
                return
            }
            let loadedMeta = try await client.fetchMeta()
            guard !Task.isCancelled, generation == loadGeneration else { return }
            switch mode {
            case .create:
                meta = loadedMeta
                applyCreateDefaults(loadedMeta)
                clearValidationErrors()
                loadState = .ready
            case .edit(let agentId):
                let detail = try await client.fetchAgentDetail(id: agentId)
                guard !Task.isCancelled, generation == loadGeneration else { return }
                meta = loadedMeta
                applyEditConfig(detail)
                clearValidationErrors()
                loadState = .ready
            }
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled || generation != loadGeneration {
                return
            }
            loadState = .failed(LoadFailure(error))
        } catch {
            guard !Task.isCancelled, generation == loadGeneration else { return }
            loadState = .failed(LoadFailure(.network))
        }
    }

    private func applyCreateDefaults(_ meta: AgentMeta) {
        agentId = ""
        name = ""
        description = ""
        icon = AgentIcon.defaultIcon
        customIconTouched = false
        model = meta.defaultModel ?? ""
        thinking = Self.defaultOption(meta.thinkingLevels, preferred: "medium")
        prompt = ""
        promptMode = Self.defaultOption(meta.promptModes, preferred: "append")
        kind = Self.defaultOption(meta.kinds, preferred: "conversational")
        runtime = Self.defaultOption(meta.runtimes, preferred: "pi-cli")
        selectedTools = meta.defaultTools
        customIconInput = ""
        customToolInput = ""
        extensions = []
        skills = []
        inputSchemaText = ""
        outputSchemaText = ""
        submitError = nil
        syncWarning = nil
    }

    private func applyEditConfig(_ detail: AgentDetail) {
        applyConfig(detail.config)
        submitError = nil
        syncWarning = nil
    }

    private func applyConfig(_ config: AgentConfig) {
        agentId = config.id
        name = config.name
        description = config.description
        icon = AgentIcon.resolved(icon: config.icon, agentId: config.id)
        customIconInput = ""
        customIconTouched = false
        model = config.model
        thinking = config.thinking
        prompt = config.prompt
        promptMode = config.promptMode
        kind = config.kind
        runtime = config.runtime
        selectedTools = config.tools
        customToolInput = ""
        extensions = config.extensions
        skills = config.skills
        inputSchemaText = Self.schemaText(config.inputSchema)
        outputSchemaText = Self.schemaText(config.outputSchema)
    }

    private static func defaultOption(_ options: [String], preferred: String) -> String {
        if options.contains(preferred) { return preferred }
        return options.first ?? preferred
    }

    private static func schemaText(_ schema: JSONValue?) -> String {
        guard let schema, schema != .null else { return "" }
        return schema.prettyPrinted
    }

    private func clearValidationErrors() {
        idError = nil
        iconError = nil
        modelError = nil
        promptError = nil
        inputSchemaError = nil
        outputSchemaError = nil
    }

    func setAgentId(_ value: String) {
        guard !isEditing else { return }
        agentId = value
        idError = nil
    }

    func setModel(_ value: String) {
        model = value
        modelError = nil
    }

    func selectIcon(_ emoji: String) {
        icon = emoji
        customIconInput = ""
        customIconTouched = false
        iconError = nil
    }

    func setCustomIconInput(_ value: String) {
        customIconInput = value
        customIconTouched = true
        switch AgentIcon.validateInput(value) {
        case .valid(let emoji):
            icon = emoji
            iconError = nil
        case .invalid(let message):
            iconError = message
        }
    }

    func setPrompt(_ value: String) {
        prompt = value
        promptError = nil
    }

    func setInputSchemaText(_ value: String) {
        inputSchemaText = value
        inputSchemaError = nil
    }

    func setOutputSchemaText(_ value: String) {
        outputSchemaText = value
        outputSchemaError = nil
    }

    func toggleBuiltinTool(_ tool: String) {
        if let index = selectedTools.firstIndex(of: tool) {
            selectedTools.remove(at: index)
        } else {
            selectedTools.append(tool)
        }
    }

    func addCustomTool() {
        let trimmed = customToolInput.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, !selectedTools.contains(trimmed) else { return }
        selectedTools.append(trimmed)
        customToolInput = ""
    }

    func removeCustomTool(_ tool: String) {
        selectedTools.removeAll { $0 == tool }
    }

    func addExtension() {
        extensions.append("")
    }

    func removeExtension(at index: Int) {
        guard extensions.indices.contains(index) else { return }
        extensions.remove(at: index)
    }

    func addSkill() {
        skills.append("")
    }

    func removeSkill(at index: Int) {
        guard skills.indices.contains(index) else { return }
        skills.remove(at: index)
    }

    func loadModels() async {
        guard !modelListLoading else { return }
        modelListLoading = true
        modelListError = nil
        modelList = []
        defer { modelListLoading = false }
        do {
            guard let client = connection.makeClient() else {
                modelListError = LoadFailure(.network)
                return
            }
            let result = try await client.listModels(keyword: "")
            guard !Task.isCancelled else { return }
            if result.ok {
                modelList = ModelListParser.parse(result.output ?? "")
                if modelList.isEmpty && !(result.output ?? "").trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
                    modelListError = LoadFailure(
                        message: "无法解析模型列表输出。",
                        hint: nil
                    )
                }
            } else {
                modelListError = LoadFailure(
                    message: result.message ?? "无法列出模型。",
                    hint: nil
                )
            }
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled { return }
            modelListError = LoadFailure(error)
        } catch {
            guard !Task.isCancelled else { return }
            modelListError = LoadFailure(.network)
        }
    }

    func selectModel(_ option: ModelOption) {
        setModel(option.id)
    }

    private enum SchemaParseResult {
        case empty
        case object(JSONValue)
        case invalid(String)
    }

    private static func parseSchema(_ text: String) -> SchemaParseResult {
        let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return .empty }
        do {
            let value = try JSONDecoder().decode(JSONValue.self, from: Data(trimmed.utf8))
            guard case .object = value else {
                return .invalid("必须是 JSON 对象。")
            }
            return .object(value)
        } catch {
            return .invalid("JSON 解析失败，请检查格式。")
        }
    }

    func submit() async {
        guard !submitting, loadState == .ready, meta != nil else { return }

        let trimmedId = agentId.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedDescription = description.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedModel = model.trimmingCharacters(in: .whitespacesAndNewlines)
        let trimmedPrompt = prompt.trimmingCharacters(in: .whitespacesAndNewlines)

        idError = !isEditing && trimmedId.isEmpty ? "id 不能为空。" : nil
        switch AgentIcon.validateInput(customIconTouched ? customIconInput : icon) {
        case .valid(let emoji):
            icon = emoji
            iconError = nil
        case .invalid(let message):
            iconError = message
        }
        modelError = trimmedModel.isEmpty ? "模型不能为空。" : nil
        promptError = trimmedPrompt.isEmpty ? "提示词不能为空。" : nil

        let inputResult = Self.parseSchema(inputSchemaText)
        let outputResult = Self.parseSchema(outputSchemaText)
        switch inputResult {
        case .invalid(let message):
            inputSchemaError = message
        case .empty, .object:
            inputSchemaError = nil
        }
        switch outputResult {
        case .invalid(let message):
            outputSchemaError = message
        case .empty, .object:
            outputSchemaError = nil
        }

        submitError = nil
        syncWarning = nil

        let validationErrors = [
            idError,
            iconError,
            modelError,
            promptError,
            inputSchemaError,
            outputSchemaError,
        ].compactMap { $0 }
        guard validationErrors.isEmpty else {
            LimeAccessibility.announce("无法\(isEditing ? "保存" : "创建")：\(validationErrors[0])")
            return
        }

        let displayName = trimmedName.isEmpty ? trimmedId : trimmedName
        let inputValue: JSONValue? = {
            if case .object(let value) = inputResult { return value }
            return nil
        }()
        let outputValue: JSONValue? = {
            if case .object(let value) = outputResult { return value }
            return nil
        }()

        submitting = true
        LimeAccessibility.announce(isEditing ? "正在保存" : "正在创建")
        defer { submitting = false }

        do {
            guard let client = connection.makeClient() else {
                submitError = LoadFailure(.network)
                announceSubmitFailure(submitError)
                return
            }
            switch mode {
            case .create:
                let input = AgentCreateInput(
                    id: trimmedId,
                    name: displayName,
                    description: trimmedDescription,
                    icon: icon,
                    model: trimmedModel,
                    thinking: thinking,
                    tools: selectedTools,
                    prompt: trimmedPrompt,
                    promptMode: promptMode,
                    kind: kind,
                    runtime: runtime,
                    inputSchema: inputValue,
                    outputSchema: outputValue
                )
                _ = try await client.createAgent(input)
                guard !Task.isCancelled else { return }
                submitError = nil
                LimeAccessibility.announce("已创建 Agent")
                onSave?(.created)
            case .edit(let id):
                let input = AgentUpdateInput(
                    name: displayName,
                    description: trimmedDescription,
                    icon: icon,
                    model: trimmedModel,
                    thinking: thinking,
                    tools: selectedTools,
                    prompt: trimmedPrompt,
                    promptMode: promptMode,
                    extensions: extensions
                        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                        .filter { !$0.isEmpty },
                    skills: skills
                        .map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                        .filter { !$0.isEmpty },
                    kind: kind,
                    runtime: runtime,
                    inputSchema: inputValue ?? .null,
                    outputSchema: outputValue ?? .null
                )
                let response = try await client.updateAgent(id: id, input)
                guard !Task.isCancelled else { return }
                if let syncError = response.syncError {
                    applyConfig(response.agent.config)
                    syncWarning = LoadFailure(
                        message: syncError.message,
                        hint: syncError.hint
                    )
                    let hint = syncError.hint ?? ""
                    LimeAccessibility.announce(hint.isEmpty ? "配置已保存，但同步失败：\(syncError.message)" : "配置已保存，但同步失败：\(syncError.message)，\(hint)")
                    onSave?(.updatedWithSyncError)
                } else {
                    syncWarning = nil
                    LimeAccessibility.announce("已保存")
                    onSave?(.updated(response.agent))
                }
            }
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled { return }
            submitError = LoadFailure(error)
            announceSubmitFailure(submitError)
        } catch {
            guard !Task.isCancelled else { return }
            submitError = LoadFailure(.network)
            announceSubmitFailure(submitError)
        }
    }

    private func announceSubmitFailure(_ failure: LoadFailure?) {
        guard let failure else { return }
        let hint = failure.hint ?? ""
        let prefix = isEditing ? "保存失败" : "创建失败"
        LimeAccessibility.announce(hint.isEmpty ? "\(prefix)：\(failure.message)" : "\(prefix)：\(failure.message)，\(hint)")
    }
}
