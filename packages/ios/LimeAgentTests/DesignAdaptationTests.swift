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

    @Test func chatPausesOnAnyUpwardUserScrollAndResumesOnlyNearBottom() {
        #expect(ChatAutoFollowPolicy.shouldPauseForUserScroll(
            previousOffsetY: 500,
            currentOffsetY: 499,
            isUserScrolling: true
        ))
        #expect(!ChatAutoFollowPolicy.shouldPauseForUserScroll(
            previousOffsetY: 500,
            currentOffsetY: 499,
            isUserScrolling: false
        ))
        #expect(!ChatAutoFollowPolicy.shouldPauseForUserScroll(
            previousOffsetY: 500,
            currentOffsetY: 520,
            isUserScrolling: true
        ))

        #expect(ChatAutoFollowPolicy.shouldResumeForUserScroll(
            previousOffsetY: 400,
            currentOffsetY: 450,
            isUserScrolling: true,
            distanceToBottom: ChatAutoFollowPolicy.resumeThreshold
        ))
        #expect(!ChatAutoFollowPolicy.shouldResumeForUserScroll(
            previousOffsetY: 400,
            currentOffsetY: 450,
            isUserScrolling: true,
            distanceToBottom: ChatAutoFollowPolicy.resumeThreshold + 1
        ))
        #expect(!ChatAutoFollowPolicy.shouldResumeForUserScroll(
            previousOffsetY: 450,
            currentOffsetY: 440,
            isUserScrolling: true,
            distanceToBottom: 10
        ))
        #expect(!ChatAutoFollowPolicy.shouldResumeForUserScroll(
            previousOffsetY: 400,
            currentOffsetY: 450,
            isUserScrolling: false,
            distanceToBottom: 10
        ))
    }

    @Test func backgroundPresetsKeepGradientsAndAddSolids() {
        #expect(LimeBackground.gradientPresets.first?.id == LimeBackground.defaultKey)
        #expect(LimeBackground.gradientPresets.count == 19)
        #expect(LimeBackground.solidPresets.count == 10)
        let ids = LimeBackground.allPresets.map(\.id)
        #expect(Set(ids).count == ids.count)
        #expect(LimeBackground.preset(for: "missing").id == LimeBackground.defaultKey)
        #expect(LimeBackground.gradientPresets.contains { $0.id == "mist" && $0.kind == .gradient })
        #expect(LimeBackground.solidPresets.allSatisfy { $0.kind == .solid })
    }

    @Test func backgroundPresetsIncludeLightAndDarkCardColors() {
        let light = LimeBackground.preset(for: "solid-card-light")
        let dark = LimeBackground.preset(for: "solid-card-dark")

        #expect(light.kind == .solid)
        #expect(light.colors == [LimeTheme.readingCardLightHex])
        #expect(!light.adaptsToDarkAppearance)
        #expect(dark.kind == .solid)
        #expect(dark.colors == [LimeTheme.readingCardDarkHex])
        #expect(!dark.adaptsToDarkAppearance)
        #expect(LimeTheme.readingCardToken.light == LimeColorValue(hex: 0xFFFFFF))
        #expect(LimeTheme.readingCardToken.dark == LimeColorValue(hex: 0x1C1C1A))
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

    @Test func readingCardUsesFixedOpaqueTokens() {
        #expect(
            LimeTheme.readingCardToken.light
                == LimeColorValue(hex: 0xFFFFFF)
        )
        #expect(
            LimeTheme.readingCardToken.dark
                == LimeColorValue(hex: 0x1C1C1A)
        )
        #expect(LimeTheme.readingCardToken.light.alpha == 1)
        #expect(LimeTheme.readingCardToken.dark.alpha == 1)
    }

    @Test func readingCardKeepsTextReadableInBothSchemes() {
        for scheme in LimeColorScheme.allCases {
            let surface = LimeTheme.readingCardToken.value(for: scheme)
            let ink = LimeTheme.inkToken.value(for: scheme)
            let secondary = LimeTheme.ink2Token.value(for: scheme)
            let link = LimeTheme.linkToken.value(for: scheme)
            let code = LimeTheme.codeForegroundToken.value(for: scheme)

            #expect(ink.contrastRatio(with: surface) >= 7, "\(scheme) body text")
            #expect(
                secondary.contrastRatio(with: surface) >= 4.5,
                "\(scheme) secondary text"
            )
            #expect(link.contrastRatio(with: surface) >= 4.5, "\(scheme) link")
            #expect(
                code.contrastRatio(with: surface) >= 4.5,
                "\(scheme) inline code"
            )
        }
    }
}
