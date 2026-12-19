import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Agent create and edit form")
struct AgentFormTests {
    private let baseAddress = "http://192.168.1.20:8787"

    private func makeConnection(_ server: StubServer) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            addressStore: FakeAddressStore(address: baseAddress),
            session: server.makeSession()
        )
    }

    private func makeModel(
        stub: AgentActionStub,
        mode: AgentFormMode = .create,
        onSave: (@MainActor (AgentSaveOutcome) -> Void)? = nil
    ) -> AgentFormModel {
        AgentFormModel(
            connection: makeConnection(stub.server),
            mode: mode,
            onSave: onSave
        )
    }

    private func makeApp(_ stub: AgentActionStub) -> AppModel {
        AppModel(
            tokenStore: FakeTokenStore(stored: "secret-token"),
            addressStore: FakeAddressStore(address: baseAddress),
            session: stub.server.makeSession()
        )
    }

    // MARK: - Fixtures

    private func jsonString(_ value: String) -> String {
        guard
            let data = try? JSONEncoder().encode(value),
            let encoded = String(data: data, encoding: .utf8)
        else {
            return "\"\(value)\""
        }
        return encoded
    }

    private func jsonArray(_ values: [String]) -> String {
        "[" + values.map(jsonString).joined(separator: ",") + "]"
    }

    private func metaJSON(
        thinkingLevels: [String] = ["minimal", "low", "medium", "high"],
        defaultTools: [String] = ["read", "bash"],
        builtinTools: [String] = ["read", "bash", "edit"],
        kinds: [String] = ["conversational", "tool"],
        runtimes: [String] = ["pi-sdk", "pi-cli"],
        promptModes: [String] = ["append", "replace"],
        defaultModel: String? = "anthropic/claude-sonnet-5"
    ) -> String {
        var fields = [
            "\"thinkingLevels\":\(jsonArray(thinkingLevels))",
            "\"defaultTools\":\(jsonArray(defaultTools))",
            "\"builtinTools\":\(jsonArray(builtinTools))",
            "\"kinds\":\(jsonArray(kinds))",
            "\"runtimes\":\(jsonArray(runtimes))",
            "\"promptModes\":\(jsonArray(promptModes))",
        ]
        if let defaultModel {
            fields.append("\"defaultModel\":\(jsonString(defaultModel))")
        }
        return "{\(fields.joined(separator: ","))}"
    }

    private func agentPayload(
        id: String = "research",
        name: String = "研究助理",
        description: String = "研究并整理资料",
        icon: String? = nil,
        model: String = "anthropic/claude-sonnet-5",
        thinking: String = "high",
        tools: [String] = ["read", "custom_tool"],
        prompt: String = "原始提示词",
        promptMode: String = "append",
        extensions: [String] = ["extensions/a.ts"],
        skills: [String] = ["skills/helper/SKILL.md"],
        kind: String = "conversational",
        runtime: String = "pi-cli",
        inputSchema: String? = nil,
        outputSchema: String? = nil,
        warnings: [String] = []
    ) -> String {
        var fields = [
            "\"id\":\(jsonString(id))",
            "\"name\":\(jsonString(name))",
            "\"description\":\(jsonString(description))",
        ]
        if let icon {
            fields.append("\"icon\":\(jsonString(icon))")
        }
        fields.append(contentsOf: [
            "\"model\":\(jsonString(model))",
            "\"thinking\":\(jsonString(thinking))",
            "\"tools\":\(jsonArray(tools))",
            "\"prompt\":\(jsonString(prompt))",
            "\"promptMode\":\(jsonString(promptMode))",
            "\"extensions\":\(jsonArray(extensions))",
            "\"skills\":\(jsonArray(skills))",
            "\"kind\":\(jsonString(kind))",
            "\"runtime\":\(jsonString(runtime))",
        ])
        if let inputSchema {
            fields.append("\"inputSchema\":\(inputSchema)")
        }
        if let outputSchema {
            fields.append("\"outputSchema\":\(outputSchema)")
        }
        return """
        {"config":{\(fields.joined(separator: ","))},"unknownFields":{},"warnings":\(jsonArray(warnings))}
        """
    }

    private func detailBody(
        id: String = "research",
        name: String = "研究助理",
        description: String = "研究并整理资料",
        icon: String? = nil,
        model: String = "anthropic/claude-sonnet-5",
        thinking: String = "high",
        tools: [String] = ["read", "custom_tool"],
        prompt: String = "原始提示词",
        promptMode: String = "append",
        extensions: [String] = ["extensions/a.ts"],
        skills: [String] = ["skills/helper/SKILL.md"],
        kind: String = "conversational",
        runtime: String = "pi-cli",
        inputSchema: String? = nil,
        outputSchema: String? = nil,
        warnings: [String] = []
    ) -> String {
        let agent = agentPayload(
            id: id,
            name: name,
            description: description,
            icon: icon,
            model: model,
            thinking: thinking,
            tools: tools,
            prompt: prompt,
            promptMode: promptMode,
            extensions: extensions,
            skills: skills,
            kind: kind,
            runtime: runtime,
            inputSchema: inputSchema,
            outputSchema: outputSchema,
            warnings: warnings
        )
        return "{\"agent\":\(agent)}"
    }

    private func updateResponse(
        id: String = "research",
        name: String = "新名称",
        description: String = "新描述",
        icon: String? = nil,
        model: String = "new-model",
        thinking: String = "low",
        tools: [String] = ["read", "custom_tool"],
        prompt: String = "新提示词",
        promptMode: String = "replace",
        extensions: [String] = ["extensions/a.ts", "extensions/new.ts"],
        skills: [String] = ["skills/s/SKILL.md"],
        kind: String = "tool",
        runtime: String = "pi-sdk",
        inputSchema: String? = nil,
        outputSchema: String? = nil,
        warnings: [String] = [],
        syncError: String? = nil
    ) -> String {
        let agent = agentPayload(
            id: id,
            name: name,
            description: description,
            icon: icon,
            model: model,
            thinking: thinking,
            tools: tools,
            prompt: prompt,
            promptMode: promptMode,
            extensions: extensions,
            skills: skills,
            kind: kind,
            runtime: runtime,
            inputSchema: inputSchema,
            outputSchema: outputSchema,
            warnings: warnings
        )
        if let syncError {
            return "{\"agent\":\(agent),\"syncError\":\(syncError)}"
        }
        return "{\"agent\":\(agent)}"
    }

    // MARK: - Meta loading

    @Test func createLoadFetchesMetaAndInitializesDefaults() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        let model = makeModel(stub: stub)
        #expect(model.loadState == .loading)
        #expect(model.meta == nil)

        await model.load()

        #expect(model.loadState == .ready)
        let meta = try #require(model.meta)
        #expect(meta.thinkingLevels == ["minimal", "low", "medium", "high"])
        #expect(meta.defaultTools == ["read", "bash"])
        #expect(meta.builtinTools == ["read", "bash", "edit"])
        #expect(meta.kinds == ["conversational", "tool"])
        #expect(meta.runtimes == ["pi-sdk", "pi-cli"])
        #expect(meta.promptModes == ["append", "replace"])
        #expect(meta.defaultModel == "anthropic/claude-sonnet-5")
        #expect(model.agentId == "")
        #expect(model.name == "")
        #expect(model.description == "")
        #expect(model.icon == "🤖")
        #expect(model.customIconInput == "")
        #expect(model.iconError == nil)
        #expect(model.model == "anthropic/claude-sonnet-5")
        #expect(model.thinking == "medium")
        #expect(model.prompt == "")
        #expect(model.promptMode == "append")
        #expect(model.kind == "conversational")
        #expect(model.runtime == "pi-cli")
        #expect(model.selectedTools == ["read", "bash"])
        #expect(model.customTools.isEmpty)
        #expect(model.extensions.isEmpty)
        #expect(model.skills.isEmpty)
        #expect(model.inputSchemaText == "")
        #expect(model.outputSchemaText == "")
        #expect(model.idError == nil)
        #expect(model.modelError == nil)
        #expect(model.promptError == nil)
        #expect(model.inputSchemaError == nil)
        #expect(model.outputSchemaError == nil)

        let requests = stub.requests("GET", "/api/meta")
        let request = try #require(requests.first)
        #expect(requests.count == 1)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
    }

    @Test func createDefaultsFallBackToFirstOptionWhenPreferredMissing() async throws {
        let stub = AgentActionStub()
        stub.setJSON(
            "GET",
            "/api/meta",
            metaJSON(
                thinkingLevels: ["low"],
                defaultTools: ["read"],
                builtinTools: ["read"],
                kinds: ["tool"],
                runtimes: ["node"],
                promptModes: ["replace"],
                defaultModel: nil
            )
        )
        let model = makeModel(stub: stub)

        await model.load()

        #expect(model.loadState == .ready)
        #expect(model.model == "")
        #expect(model.thinking == "low")
        #expect(model.promptMode == "replace")
        #expect(model.kind == "tool")
        #expect(model.runtime == "node")
        #expect(model.selectedTools == ["read"])
    }

    @Test func metaLoadFailureShowsErrorAndCanRetry() async throws {
        let stub = AgentActionStub()
        stub.setJSON(
            "GET",
            "/api/meta",
            #"{"error":{"code":"META_FAILED","message":"元数据加载失败。","hint":"请稍后重试。"}}"#,
            status: 503
        )
        let model = makeModel(stub: stub)

        await model.load()

        #expect(model.loadState == .failed(LoadFailure(
            message: "元数据加载失败。",
            hint: "请稍后重试。"
        )))
        #expect(model.meta == nil)
        #expect(stub.requests("GET", "/api/meta").count == 1)

        stub.setJSON("GET", "/api/meta", metaJSON(defaultModel: "fallback-model"))
        await model.load()

        #expect(model.loadState == .ready)
        #expect(model.model == "fallback-model")
        #expect(stub.requests("GET", "/api/meta").count == 2)
    }

    @Test func editLoadFetchesMetaAndDetailAndPrefillsForm() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON(
            "GET",
            "/api/agents/research",
            detailBody(
                inputSchema: #"{"type":"object"}"#,
                outputSchema: #"{"type":"string"}"#,
                warnings: ["配置中有未知字段。"]
            )
        )
        let model = makeModel(stub: stub, mode: .edit(agentId: "research"))

        await model.load()

        #expect(model.loadState == .ready)
        #expect(model.isEditing)
        #expect(model.agentId == "research")
        #expect(model.name == "研究助理")
        #expect(model.description == "研究并整理资料")
        #expect(model.model == "anthropic/claude-sonnet-5")
        #expect(model.thinking == "high")
        #expect(model.prompt == "原始提示词")
        #expect(model.promptMode == "append")
        #expect(model.kind == "conversational")
        #expect(model.runtime == "pi-cli")
        #expect(model.selectedTools == ["read", "custom_tool"])
        #expect(model.customTools == ["custom_tool"])
        #expect(model.extensions == ["extensions/a.ts"])
        #expect(model.skills == ["skills/helper/SKILL.md"])
        #expect(model.inputSchemaText == "{\n  \"type\": \"object\"\n}")
        #expect(model.outputSchemaText == "{\n  \"type\": \"string\"\n}")
        #expect(stub.requests("GET", "/api/meta").count == 1)
        #expect(stub.requests("GET", "/api/agents/research").count == 1)
    }

    @Test func editLoadFailureShowsErrorAndCanRetry() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON(
            "GET",
            "/api/agents/research",
            #"{"error":{"code":"AGENT_NOT_FOUND","message":"Agent 不存在。","hint":"返回列表后重试。"}}"#,
            status: 404
        )
        let model = makeModel(stub: stub, mode: .edit(agentId: "research"))

        await model.load()

        #expect(model.loadState == .failed(LoadFailure(
            message: "Agent 不存在。",
            hint: "返回列表后重试。"
        )))
        #expect(stub.requests("GET", "/api/agents/research").count == 1)

        stub.setJSON("GET", "/api/agents/research", detailBody(name: "重新加载的名称"))
        await model.load()

        #expect(model.loadState == .ready)
        #expect(model.name == "重新加载的名称")
        #expect(model.agentId == "research")
        #expect(stub.requests("GET", "/api/agents/research").count == 2)
    }

    // MARK: - Validation and schemas

    @Test func requiredFieldValidationBlocksSubmitAndClearsOnEdit() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        let model = makeModel(stub: stub)
        await model.load()
        model.setAgentId("   ")
        model.setModel("   ")
        model.setPrompt("  \n ")

        await model.submit()

        #expect(model.idError == "id 不能为空。")
        #expect(model.modelError == "模型不能为空。")
        #expect(model.promptError == "提示词不能为空。")
        #expect(!model.submitting)
        #expect(model.submitError == nil)
        #expect(stub.requests("POST", "/api/agents").isEmpty)

        model.setAgentId("research")
        #expect(model.idError == nil)
        model.setModel("anthropic/claude-sonnet-5")
        #expect(model.modelError == nil)
        model.setPrompt("请研究这个问题。")
        #expect(model.promptError == nil)
    }

    @Test func schemaValidationRequiresJsonObjectAndAllowsBlank() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON(
            "POST",
            "/api/agents",
            detailBody(id: "research", name: "research"),
            status: 201
        )
        let model = makeModel(stub: stub)
        await model.load()
        model.setAgentId("research")
        model.setModel("anthropic/claude-sonnet-5")
        model.setPrompt("提示词")
        model.setInputSchemaText("[]")
        model.setOutputSchemaText("{broken")

        await model.submit()

        #expect(model.inputSchemaError == "必须是 JSON 对象。")
        #expect(model.outputSchemaError == "JSON 解析失败，请检查格式。")
        #expect(stub.requests("POST", "/api/agents").isEmpty)

        model.setInputSchemaText("  ")
        #expect(model.inputSchemaError == nil)
        model.setOutputSchemaText("null")
        #expect(model.outputSchemaError == nil)
        await model.submit()
        #expect(model.outputSchemaError == "必须是 JSON 对象。")
        #expect(stub.requests("POST", "/api/agents").isEmpty)

        model.setOutputSchemaText("")
        #expect(model.outputSchemaError == nil)
        await model.submit()

        let requests = stub.requests("POST", "/api/agents")
        #expect(requests.count == 1)
        let request = try #require(requests.first)
        let json = try requestBodyJSON(request)
        #expect(json["inputSchema"] == nil)
        #expect(json["outputSchema"] == nil)
    }

    @Test func customToolAndPathOperationsRespectDefaults() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON("GET", "/api/agents/research", detailBody())
        let createModel = makeModel(stub: stub)
        await createModel.load()

        #expect(createModel.selectedTools == ["read", "bash"])
        #expect(createModel.customTools.isEmpty)

        createModel.toggleBuiltinTool("edit")
        #expect(createModel.selectedTools == ["read", "bash", "edit"])
        createModel.toggleBuiltinTool("bash")
        #expect(createModel.selectedTools == ["read", "edit"])

        createModel.customToolInput = "   "
        createModel.addCustomTool()
        #expect(createModel.selectedTools == ["read", "edit"])

        createModel.customToolInput = "  web_search  "
        createModel.addCustomTool()
        #expect(createModel.selectedTools == ["read", "edit", "web_search"])
        #expect(createModel.customTools == ["web_search"])
        #expect(createModel.customToolInput == "")

        createModel.customToolInput = "web_search"
        createModel.addCustomTool()
        #expect(createModel.selectedTools == ["read", "edit", "web_search"])
        #expect(createModel.customToolInput == "web_search")

        createModel.removeCustomTool("web_search")
        #expect(createModel.selectedTools == ["read", "edit"])
        #expect(createModel.customTools.isEmpty)

        let editModel = makeModel(stub: stub, mode: .edit(agentId: "research"))
        await editModel.load()
        #expect(editModel.extensions == ["extensions/a.ts"])
        #expect(editModel.skills == ["skills/helper/SKILL.md"])

        editModel.addExtension()
        #expect(editModel.extensions.count == 2)
        editModel.extensions[1] = "extensions/b.ts"
        editModel.removeExtension(at: 0)
        #expect(editModel.extensions == ["extensions/b.ts"])
        editModel.removeExtension(at: 99)
        #expect(editModel.extensions == ["extensions/b.ts"])

        editModel.addSkill()
        #expect(editModel.skills.count == 2)
        editModel.skills[1] = "skills/other/SKILL.md"
        editModel.removeSkill(at: 0)
        #expect(editModel.skills == ["skills/other/SKILL.md"])
    }

    // MARK: - Agent icon

    @Test func iconPresetsAndCustomInputUpdateSelectionAndValidate() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON(
            "POST",
            "/api/agents",
            detailBody(id: "research", name: "research", icon: "🐙"),
            status: 201
        )
        let model = makeModel(stub: stub)
        await model.load()

        #expect(AgentIcon.presetGroups.map(\.label) == [
            "通用", "工作", "人物", "动物", "自然", "物品",
            "科技", "表情", "手势", "食物", "活动", "旅行", "符号", "旗帜",
        ])
        #expect(AgentIcon.presetGroups.allSatisfy { !$0.icons.isEmpty })
        let presetIcons = AgentIcon.presetGroups.flatMap(\.icons)
        #expect(presetIcons.count == 728)
        #expect(Set(presetIcons).count == presetIcons.count)
        #expect(presetIcons.contains("🤖"))
        #expect(model.icon == "🤖")
        #expect(model.previewAgentId == "new-agent")

        model.selectIcon("🦊")
        #expect(model.icon == "🦊")
        #expect(model.customIconInput == "")
        #expect(model.iconError == nil)

        model.setCustomIconInput("  🇨🇳  ")
        #expect(model.icon == "🇨🇳")
        #expect(model.customIconInput == "  🇨🇳  ")
        #expect(model.iconError == nil)

        model.setCustomIconInput("👩🏽‍💻")
        #expect(model.icon == "👩🏽‍💻")
        #expect(model.iconError == nil)

        model.setCustomIconInput("  🐙  ")
        #expect(model.icon == "🐙")
        #expect(model.iconError == nil)

        model.setAgentId("research")
        model.setModel("anthropic/claude-sonnet-5")
        model.setPrompt("提示词")
        await model.submit()

        let request = try #require(stub.requests("POST", "/api/agents").first)
        let json = try requestBodyJSON(request)
        #expect(json["icon"] as? String == "🐙")
        #expect(model.iconError == nil)
    }

    @Test func invalidCustomIconShowsMessageKeepsSelectionAndBlocksSubmit() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON(
            "POST",
            "/api/agents",
            detailBody(id: "research", name: "research", icon: "🐼"),
            status: 201
        )
        let model = makeModel(stub: stub)
        await model.load()
        model.setAgentId("research")
        model.setModel("anthropic/claude-sonnet-5")
        model.setPrompt("提示词")
        model.selectIcon("🦊")

        model.setCustomIconInput("   ")
        #expect(model.icon == "🦊")
        #expect(model.iconError?.contains("空白") == true)

        model.setCustomIconInput("")
        #expect(model.icon == "🦊")
        #expect(model.iconError?.contains("不能为空") == true)

        model.setCustomIconInput("🦊🐼")
        #expect(model.icon == "🦊")
        #expect(model.iconError?.contains("只能") == true)

        await model.submit()
        #expect(stub.requests("POST", "/api/agents").isEmpty)
        #expect(!model.submitting)
        #expect(model.iconError?.contains("只能") == true)

        model.selectIcon("🐼")
        #expect(model.icon == "🐼")
        #expect(model.customIconInput == "")
        #expect(model.iconError == nil)

        await model.submit()
        let request = try #require(stub.requests("POST", "/api/agents").first)
        let json = try requestBodyJSON(request)
        #expect(json["icon"] as? String == "🐼")
    }

    @Test func editLoadsSavedOrFallbackIconAndSubmitsCurrentIcon() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON(
            "GET",
            "/api/agents/research",
            detailBody(id: "research", name: "研究助理", icon: "🦊")
        )
        stub.setJSON(
            "PATCH",
            "/api/agents/research",
            updateResponse(id: "research", name: "研究助理", icon: "🐼")
        )
        var outcomes: [AgentSaveOutcome] = []
        let savedModel = makeModel(
            stub: stub,
            mode: .edit(agentId: "research"),
            onSave: { outcomes.append($0) }
        )
        await savedModel.load()

        #expect(savedModel.icon == "🦊")
        #expect(savedModel.previewAgentId == "research")
        savedModel.selectIcon("🐼")
        await savedModel.submit()

        let savedRequest = try #require(
            stub.requests("PATCH", "/api/agents/research").first
        )
        let savedJSON = try requestBodyJSON(savedRequest)
        #expect(savedJSON["icon"] as? String == "🐼")
        let outcome = try #require(outcomes.first)
        guard case .updated(let detail) = outcome else {
            Issue.record("编辑成功应通知 updated")
            return
        }
        #expect(detail.config.icon == "🐼")

        stub.setJSON(
            "GET",
            "/api/agents/legacy",
            detailBody(id: "legacy", name: "旧助手")
        )
        stub.setJSON(
            "PATCH",
            "/api/agents/legacy",
            updateResponse(id: "legacy", name: "旧助手", icon: "⚡")
        )
        let fallbackModel = makeModel(stub: stub, mode: .edit(agentId: "legacy"))
        await fallbackModel.load()

        #expect(fallbackModel.icon == "⚡")
        await fallbackModel.submit()

        let fallbackRequest = try #require(
            stub.requests("PATCH", "/api/agents/legacy").first
        )
        let fallbackJSON = try requestBodyJSON(fallbackRequest)
        #expect(fallbackJSON["icon"] as? String == "⚡")
        #expect(stub.requests("PATCH", "/api/agents/legacy").count == 1)
    }

    // MARK: - Create submission

    @Test func createSubmitSendsTrimmedPayloadAndNotifiesOutcome() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON(
            "POST",
            "/api/agents",
            detailBody(id: "research", name: "research"),
            status: 201
        )
        var outcomes: [AgentSaveOutcome] = []
        let model = makeModel(stub: stub, onSave: { outcomes.append($0) })
        await model.load()
        #expect(model.icon == "🤖")

        model.setAgentId("  research  ")
        model.name = "   "
        model.description = "  研究并整理  "
        model.setModel("  anthropic/claude-sonnet-5  ")
        model.thinking = "high"
        model.setPrompt("  请研究这个问题  ")
        model.promptMode = "replace"
        model.kind = "tool"
        model.runtime = "pi-sdk"
        model.toggleBuiltinTool("bash")
        model.customToolInput = "  web_search  "
        model.addCustomTool()
        model.setInputSchemaText(#"{"type":"object","properties":{"q":{"type":"string"}}}"#)

        await model.submit()

        #expect(!model.submitting)
        #expect(model.submitError == nil)
        #expect(model.idError == nil)
        #expect(model.modelError == nil)
        #expect(model.promptError == nil)
        #expect(model.inputSchemaError == nil)
        #expect(model.outputSchemaError == nil)

        let outcome = try #require(outcomes.first)
        guard case .created = outcome else {
            Issue.record("创建成功应通知 created")
            return
        }

        let requests = stub.requests("POST", "/api/agents")
        let request = try #require(requests.first)
        #expect(requests.count == 1)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        let json = try requestBodyJSON(request)
        #expect(json.keys.sorted() == [
            "description",
            "icon",
            "id",
            "inputSchema",
            "kind",
            "model",
            "name",
            "prompt",
            "promptMode",
            "runtime",
            "thinking",
            "tools",
        ])
        #expect(json["id"] as? String == "research")
        #expect(json["name"] as? String == "research")
        #expect(json["description"] as? String == "研究并整理")
        #expect(json["icon"] as? String == "🤖")
        #expect(json["model"] as? String == "anthropic/claude-sonnet-5")
        #expect(json["thinking"] as? String == "high")
        #expect(json["tools"] as? [String] == ["read", "web_search"])
        #expect(json["prompt"] as? String == "请研究这个问题")
        #expect(json["promptMode"] as? String == "replace")
        #expect(json["kind"] as? String == "tool")
        #expect(json["runtime"] as? String == "pi-sdk")
        #expect(json["outputSchema"] == nil)
        #expect(json["extensions"] == nil)
        #expect(json["skills"] == nil)
        let schema = try #require(json["inputSchema"] as? [String: Any])
        #expect(schema["type"] as? String == "object")
        let properties = try #require(schema["properties"] as? [String: Any])
        let query = try #require(properties["q"] as? [String: Any])
        #expect(query["type"] as? String == "string")
    }

    @Test func createSubmitInFlightDisablesAndCancelsWithoutError() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.set("POST", "/api/agents", .pending)
        var outcomes: [AgentSaveOutcome] = []
        let model = makeModel(stub: stub, onSave: { outcomes.append($0) })
        await model.load()
        model.setAgentId("research")
        model.setModel("anthropic/claude-sonnet-5")
        model.setPrompt("提示词")

        let task = Task { await model.submit() }
        await stub.server.waitForRequestCount(2)
        #expect(model.submitting)

        await model.submit()
        #expect(stub.requests("POST", "/api/agents").count == 1)

        task.cancel()
        await task.value

        #expect(!model.submitting)
        #expect(model.submitError == nil)
        #expect(outcomes.isEmpty)
    }

    // MARK: - Edit submission

    @Test func editSubmitSendsPayloadWithoutIdAndClearsBlankSchemas() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON(
            "GET",
            "/api/agents/research",
            detailBody(
                inputSchema: #"{"type":"object"}"#,
                outputSchema: #"{"type":"string"}"#
            )
        )
        stub.setJSON(
            "PATCH",
            "/api/agents/research",
            updateResponse(outputSchema: #"{"type":"object"}"#)
        )
        var outcomes: [AgentSaveOutcome] = []
        let model = makeModel(
            stub: stub,
            mode: .edit(agentId: "research"),
            onSave: { outcomes.append($0) }
        )
        await model.load()
        #expect(model.icon == "🎯")

        model.setAgentId("hacked")
        #expect(model.agentId == "research")
        model.name = "  新名称  "
        model.description = "  新描述  "
        model.setModel("  new-model  ")
        model.thinking = "low"
        model.setPrompt("  新提示词  ")
        model.promptMode = "replace"
        model.kind = "tool"
        model.runtime = "pi-sdk"
        model.extensions = [" extensions/a.ts ", "", "extensions/new.ts"]
        model.skills = [" skills/s/SKILL.md ", "   "]
        model.setInputSchemaText("   ")
        model.setOutputSchemaText(#"{"type":"object"}"#)

        await model.submit()

        #expect(!model.submitting)
        #expect(model.submitError == nil)
        #expect(model.syncWarning == nil)
        let outcome = try #require(outcomes.first)
        guard case .updated(let detail) = outcome else {
            Issue.record("编辑成功应通知 updated")
            return
        }
        #expect(detail.config.name == "新名称")

        let requests = stub.requests("PATCH", "/api/agents/research")
        let request = try #require(requests.first)
        #expect(requests.count == 1)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        let json = try requestBodyJSON(request)
        #expect(json.keys.sorted() == [
            "description",
            "extensions",
            "icon",
            "inputSchema",
            "kind",
            "model",
            "name",
            "outputSchema",
            "prompt",
            "promptMode",
            "runtime",
            "skills",
            "thinking",
            "tools",
        ])
        #expect(json["id"] == nil)
        #expect(json["name"] as? String == "新名称")
        #expect(json["description"] as? String == "新描述")
        #expect(json["icon"] as? String == "🎯")
        #expect(json["model"] as? String == "new-model")
        #expect(json["thinking"] as? String == "low")
        #expect(json["tools"] as? [String] == ["read", "custom_tool"])
        #expect(json["prompt"] as? String == "新提示词")
        #expect(json["promptMode"] as? String == "replace")
        #expect(json["extensions"] as? [String] == ["extensions/a.ts", "extensions/new.ts"])
        #expect(json["skills"] as? [String] == ["skills/s/SKILL.md"])
        #expect(json["kind"] as? String == "tool")
        #expect(json["runtime"] as? String == "pi-sdk")
        #expect(json["inputSchema"] is NSNull)
        let outputSchema = try #require(json["outputSchema"] as? [String: Any])
        #expect(outputSchema["type"] as? String == "object")
    }

    @Test func editSubmitSuccessWithSyncErrorKeepsSavedResultAndShowsWarning() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON("GET", "/api/agents/research", detailBody())
        stub.setJSON(
            "PATCH",
            "/api/agents/research",
            updateResponse(
                name: "已保存名称",
                description: "已保存描述",
                prompt: "已保存提示词",
                warnings: ["配置已保存，但有警告。"],
                syncError: #"{"code":"SYNC_FAILED","message":"同步失败。","hint":"请检查 Agent 配置。"}"#
            )
        )
        var outcomes: [AgentSaveOutcome] = []
        let model = makeModel(
            stub: stub,
            mode: .edit(agentId: "research"),
            onSave: { outcomes.append($0) }
        )
        await model.load()
        model.name = "本地名称"
        model.description = "本地描述"
        model.setPrompt("本地提示词")

        await model.submit()

        let expectedWarning = LoadFailure(
            message: "同步失败。",
            hint: "请检查 Agent 配置。"
        )
        #expect(!model.submitting)
        #expect(model.submitError == nil)
        #expect(model.syncWarning == expectedWarning)
        #expect(model.loadState == .ready)
        #expect(model.name == "已保存名称")
        #expect(model.description == "已保存描述")
        #expect(model.prompt == "已保存提示词")

        let outcome = try #require(outcomes.first)
        guard case .updatedWithSyncError = outcome else {
            Issue.record("syncError 应通知 updatedWithSyncError")
            return
        }

        stub.setJSON(
            "PATCH",
            "/api/agents/research",
            updateResponse(name: "再次保存")
        )
        model.name = "再次保存"
        await model.submit()

        #expect(model.syncWarning == nil)
        #expect(model.submitError == nil)
        #expect(outcomes.count == 2)
        guard case .updated = outcomes[1] else {
            Issue.record("重试成功后应通知 updated")
            return
        }
        #expect(stub.requests("PATCH", "/api/agents/research").count == 2)
    }

    @Test func editSubmitFailureShowsServerErrorAndKeepsFormForRetry() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON("GET", "/api/agents/research", detailBody())
        stub.setJSON(
            "PATCH",
            "/api/agents/research",
            #"{"error":{"code":"INVALID_REQUEST_BODY","message":"模型无效。","hint":"请选择一个可用模型。"}}"#,
            status: 400
        )
        var outcomes: [AgentSaveOutcome] = []
        let model = makeModel(
            stub: stub,
            mode: .edit(agentId: "research"),
            onSave: { outcomes.append($0) }
        )
        await model.load()
        model.name = "未保存名称"
        model.setModel("bad-model")
        model.setPrompt("未保存提示词")
        model.extensions = ["extensions/keep.ts"]

        await model.submit()

        #expect(!model.submitting)
        #expect(model.submitError == LoadFailure(
            message: "模型无效。",
            hint: "请选择一个可用模型。"
        ))
        #expect(model.syncWarning == nil)
        #expect(model.loadState == .ready)
        #expect(model.name == "未保存名称")
        #expect(model.model == "bad-model")
        #expect(model.prompt == "未保存提示词")
        #expect(model.extensions == ["extensions/keep.ts"])
        #expect(outcomes.isEmpty)
        #expect(stub.requests("PATCH", "/api/agents/research").count == 1)

        stub.setJSON("PATCH", "/api/agents/research", updateResponse(name: "保存成功"))
        await model.submit()

        #expect(model.submitError == nil)
        #expect(outcomes.count == 1)
        guard case .updated = outcomes[0] else {
            Issue.record("重试成功后应通知 updated")
            return
        }
        #expect(stub.requests("PATCH", "/api/agents/research").count == 2)
    }

    // MARK: - Model list

    @Test func listModelsLoadsFullParsedListAndShowsMessageOnFailure() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON(
            "GET",
            "/api/models",
            #"{"ok":true,"output":"provider               model                       context  max-out  thinking  images\nanthropic              claude-sonnet-5             1M       128K     yes       yes   \nopencode-go            deepseek-v4.1-flash         1M       384K     yes       yes   \nopencode-go-anthropic  deepseek-v4.1-flash         128K     16.4K    no        no    "}"#
        )
        let model = makeModel(stub: stub)
        await model.load()
        model.setModel("opencode-go/deepseek-v4.1-flash")

        await model.loadModels()

        #expect(!model.modelListLoading)
        #expect(model.modelListError == nil)
        #expect(model.modelList == [
            ModelOption(
                provider: "anthropic",
                model: "claude-sonnet-5",
                context: "1M",
                maxOut: "128K",
                supportsThinking: true,
                supportsImages: true
            ),
            ModelOption(
                provider: "opencode-go",
                model: "deepseek-v4.1-flash",
                context: "1M",
                maxOut: "384K",
                supportsThinking: true,
                supportsImages: true
            ),
            ModelOption(
                provider: "opencode-go-anthropic",
                model: "deepseek-v4.1-flash",
                context: "128K",
                maxOut: "16.4K",
                supportsThinking: false,
                supportsImages: false
            ),
        ])
        var requests = stub.requests("GET", "/api/models")
        #expect(requests.count == 1)
        var request = try #require(requests.first)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        let firstURL = try #require(request.url)
        var components = try #require(
            URLComponents(url: firstURL, resolvingAgainstBaseURL: false)
        )
        // Always list all models, regardless of the current model field value.
        #expect(components.queryItems == [URLQueryItem(name: "keyword", value: "")])

        model.selectModel(model.modelList[2])
        #expect(model.model == "opencode-go-anthropic/deepseek-v4.1-flash")

        stub.setJSON(
            "GET",
            "/api/models",
            #"{"ok":false,"message":"pi 未安装或不在 PATH 中。"}"#
        )
        await model.loadModels()

        #expect(!model.modelListLoading)
        #expect(model.modelList.isEmpty)
        #expect(model.modelListError == LoadFailure(
            message: "pi 未安装或不在 PATH 中。",
            hint: nil
        ))
        requests = stub.requests("GET", "/api/models")
        #expect(requests.count == 2)
        request = try #require(requests.last)
        let secondURL = try #require(request.url)
        components = try #require(
            URLComponents(url: secondURL, resolvingAgainstBaseURL: false)
        )
        #expect(components.queryItems == [URLQueryItem(name: "keyword", value: "")])
    }

    @Test func modelListParserSkipsInvalidLinesAndDuplicates() {
        let output = """
        provider  model  context  max-out  thinking  images
        anthropic  claude-sonnet-5  1M  128K  yes  yes
        malformed line
        anthropic  claude-sonnet-5  1M  128K  yes  yes
        local  my-model  32K  4K  no  maybe
        local  vision  with spaces  64K  8K  no  yes
        """

        let options = ModelListParser.parse(output)

        #expect(options == [
            ModelOption(
                provider: "anthropic",
                model: "claude-sonnet-5",
                context: "1M",
                maxOut: "128K",
                supportsThinking: true,
                supportsImages: true
            ),
            ModelOption(
                provider: "local",
                model: "vision with spaces",
                context: "64K",
                maxOut: "8K",
                supportsThinking: false,
                supportsImages: true
            ),
        ])
    }

    @Test func listModelsInFlightShowsLoadingAndIgnoresDuplicateCalls() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.set("GET", "/api/models", .pending)
        let model = makeModel(stub: stub)
        await model.load()
        model.setModel("claude")

        let task = Task { await model.loadModels() }
        await stub.server.waitForRequestCount(2)

        #expect(model.modelListLoading)
        await model.loadModels()
        #expect(stub.requests("GET", "/api/models").count == 1)

        task.cancel()
        await task.value

        #expect(!model.modelListLoading)
        #expect(model.modelList.isEmpty)
        #expect(model.modelListError == nil)
    }

    // MARK: - Navigation and refresh

    @Test func createSuccessReturnsToAgentsListAndRefreshes() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON(
            "POST",
            "/api/agents",
            detailBody(id: "new-agent", name: "新 Agent"),
            status: 201
        )
        stub.setJSON(
            "GET",
            "/api/agents",
            #"{"agents":[{"id":"new-agent","name":"新 Agent","description":"d","model":"anthropic/claude-sonnet-5"}]}"#
        )
        let app = makeApp(stub)
        let home = try #require(app.home)
        home.selectedTab = .sessions
        home.agentsPath = []
        home.openAgentCreate()
        #expect(home.selectedTab == .agents)
        #expect(home.agentsPath == [.create])

        let model = home.makeAgentFormModel(mode: .create)
        await model.load()
        model.setAgentId("new-agent")
        model.name = "新 Agent"
        model.setModel("anthropic/claude-sonnet-5")
        model.setPrompt("提示词")

        await model.submit()

        #expect(home.selectedTab == .agents)
        #expect(home.agentsPath.isEmpty)
        await waitUntil {
            if case .loaded(let agents) = home.agentsList.state {
                return agents.map(\.id) == ["new-agent"]
            }
            return false
        }
        #expect(stub.requests("POST", "/api/agents").count == 1)
        #expect(stub.requests("GET", "/api/agents").count == 1)
    }

    @Test func editSuccessReturnsToUpdatedDetailAndRefreshes() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON("GET", "/api/agents/research", detailBody())
        stub.setJSON(
            "PATCH",
            "/api/agents/research",
            updateResponse(name: "新名称", icon: "🐼")
        )
        stub.setJSON(
            "GET",
            "/api/agents",
            #"{"agents":[{"id":"research","name":"新名称","description":"新描述","model":"new-model","icon":"🐼"}]}"#
        )
        let app = makeApp(stub)
        let home = try #require(app.home)
        home.selectedTab = .agents
        home.agentsPath = [.detail(agentId: "research", agentName: "研究助理")]

        home.openAgentEdit(agentId: "research")
        #expect(home.agentsPath == [
            .detail(agentId: "research", agentName: "研究助理"),
            .edit(agentId: "research"),
        ])
        let refreshTokenBefore = home.agentDetailRefreshToken

        let model = home.makeAgentFormModel(mode: .edit(agentId: "research"))
        await model.load()
        model.name = "新名称"
        await model.submit()

        #expect(home.selectedTab == .agents)
        #expect(home.agentsPath == [.detail(agentId: "research", agentName: "新名称")])
        #expect(home.agentDetailRefreshToken == refreshTokenBefore + 1)
        await waitUntil {
            if case .loaded(let agents) = home.agentsList.state {
                return agents.first?.name == "新名称"
                    && agents.first?.icon == "🐼"
            }
            return false
        }
        #expect(stub.requests("PATCH", "/api/agents/research").count == 1)
        #expect(stub.requests("GET", "/api/agents").count == 1)
    }

    @Test func editSyncErrorKeepsFormRouteAndRefreshesList() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON("GET", "/api/agents/research", detailBody())
        stub.setJSON(
            "PATCH",
            "/api/agents/research",
            updateResponse(
                name: "已保存名称",
                syncError: #"{"code":"SYNC_FAILED","message":"同步失败。","hint":"请检查 Agent 配置。"}"#
            )
        )
        stub.setJSON(
            "GET",
            "/api/agents",
            #"{"agents":[{"id":"research","name":"已保存名称","description":"新描述","model":"new-model"}]}"#
        )
        let app = makeApp(stub)
        let home = try #require(app.home)
        home.selectedTab = .agents
        home.agentsPath = [
            .detail(agentId: "research", agentName: "研究助理"),
            .edit(agentId: "research"),
        ]
        let model = home.makeAgentFormModel(mode: .edit(agentId: "research"))
        await model.load()
        model.name = "已保存名称"

        await model.submit()

        #expect(home.agentsPath == [
            .detail(agentId: "research", agentName: "研究助理"),
            .edit(agentId: "research"),
        ])
        #expect(model.loadState == .ready)
        #expect(model.syncWarning == LoadFailure(
            message: "同步失败。",
            hint: "请检查 Agent 配置。"
        ))
        await waitUntil {
            if case .loaded(let agents) = home.agentsList.state {
                return agents.first?.name == "已保存名称"
            }
            return false
        }
        #expect(stub.requests("GET", "/api/agents").count == 1)
    }

    @Test func cancelPopsFormWithoutSaving() async throws {
        let stub = AgentActionStub()
        let app = makeApp(stub)
        let home = try #require(app.home)
        home.selectedTab = .agents
        home.agentsPath = [.detail(agentId: "research", agentName: "研究助理")]
        home.openAgentEdit(agentId: "research")
        #expect(home.agentsPath.count == 2)

        home.cancelAgentForm()

        #expect(home.agentsPath == [.detail(agentId: "research", agentName: "研究助理")])
        home.openAgentCreate()
        #expect(home.agentsPath.last == .create)
        home.cancelAgentForm()
        #expect(home.agentsPath == [.detail(agentId: "research", agentName: "研究助理")])
        #expect(stub.server.requests.isEmpty)
    }

    @Test func editingFromChatDetailStaysOnSessionsStackAndReturnsToDetail() async throws {
        let stub = AgentActionStub()
        stub.setJSON("GET", "/api/meta", metaJSON())
        stub.setJSON("GET", "/api/agents/research", detailBody())
        stub.setJSON(
            "PATCH",
            "/api/agents/research",
            updateResponse(name: "新名称", icon: "🐼")
        )
        stub.setJSON(
            "GET",
            "/api/agents",
            #"{"agents":[{"id":"research","name":"新名称","description":"新描述","model":"new-model","icon":"🐼"}]}"#
        )
        let app = makeApp(stub)
        let home = try #require(app.home)
        let chatRoute = SessionsRoute.chat(
            agentId: "research",
            agentName: "研究助理",
            sessionId: "s1"
        )
        home.selectedTab = .sessions
        home.sessionsPath = [
            chatRoute,
            .detail(agentId: "research", agentName: "研究助理"),
        ]
        home.agentsPath = [.detail(agentId: "writer", agentName: "文档编辑")]

        home.openAgentEdit(agentId: "research")
        #expect(home.selectedTab == .sessions)
        #expect(home.agentsPath == [.detail(agentId: "writer", agentName: "文档编辑")])
        #expect(home.sessionsPath == [
            chatRoute,
            .detail(agentId: "research", agentName: "研究助理"),
            .edit(agentId: "research"),
        ])

        home.cancelAgentForm()
        #expect(home.sessionsPath == [
            chatRoute,
            .detail(agentId: "research", agentName: "研究助理"),
        ])

        home.openAgentEdit(agentId: "research")
        let model = home.makeAgentFormModel(mode: .edit(agentId: "research"))
        await model.load()
        model.name = "新名称"
        await model.submit()

        #expect(home.selectedTab == .sessions)
        #expect(home.sessionsPath == [
            chatRoute,
            .detail(agentId: "research", agentName: "新名称"),
        ])
        #expect(stub.requests("PATCH", "/api/agents/research").count == 1)
    }
}
