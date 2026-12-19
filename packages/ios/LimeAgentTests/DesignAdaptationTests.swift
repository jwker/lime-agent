import Testing
@testable import LimeAgent

@Suite("Design walkthrough and device adaptation")
struct DesignAdaptationTests {
    @Test func chatAutoFollowsWhileAtBottomOrBeforeInitialScroll() {
        #expect(ChatAutoFollowPolicy.shouldFollow(
            hasScrolledToBottom: false,
            isNearBottom: true,
            hasPendingAnchor: false,
            hasNewItems: true
        ))
        #expect(ChatAutoFollowPolicy.shouldFollow(
            hasScrolledToBottom: true,
            isNearBottom: true,
            hasPendingAnchor: false,
            hasNewItems: true
        ))
    }

    @Test func chatDoesNotForceScrollWhileBrowsingUpwardOrRestoringAnchor() {
        #expect(!ChatAutoFollowPolicy.shouldFollow(
            hasScrolledToBottom: true,
            isNearBottom: false,
            hasPendingAnchor: false,
            hasNewItems: true
        ))
        #expect(!ChatAutoFollowPolicy.shouldFollow(
            hasScrolledToBottom: false,
            isNearBottom: true,
            hasPendingAnchor: true,
            hasNewItems: true
        ))
        #expect(!ChatAutoFollowPolicy.shouldFollow(
            hasScrolledToBottom: false,
            isNearBottom: true,
            hasPendingAnchor: false,
            hasNewItems: false
        ))
    }

    @Test func backgroundPresetsKeepGradientsAndAddSolids() {
        #expect(LimeBackground.gradientPresets.first?.id == LimeBackground.defaultKey)
        #expect(LimeBackground.gradientPresets.count == 19)
        #expect(LimeBackground.solidPresets.count == 8)
        let ids = LimeBackground.allPresets.map(\.id)
        #expect(Set(ids).count == ids.count)
        #expect(LimeBackground.preset(for: "missing").id == LimeBackground.defaultKey)
        #expect(LimeBackground.gradientPresets.contains { $0.id == "mist" && $0.kind == .gradient })
        #expect(LimeBackground.solidPresets.allSatisfy { $0.kind == .solid })
    }

    @Test func conversationalAgentKindUsesSessionTerminology() {
        let config = AgentConfig(
            id: "research-assistant",
            name: "研究助理",
            description: "",
            model: "claude-sonnet-5-5",
            thinking: "medium",
            tools: [],
            prompt: "",
            promptMode: "append",
            extensions: [],
            skills: [],
            kind: "conversational",
            runtime: "pi-sdk",
            inputSchema: nil,
            outputSchema: nil
        )
        #expect(config.kindLabel == "会话型")
        #expect(!config.kindLabel.contains("对话"))
    }
}
