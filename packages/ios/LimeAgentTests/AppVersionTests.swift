import Testing
@testable import LimeAgent

@Suite("AppVersion")
struct AppVersionTests {
    @Test func formatsDisplayTextFromVersionData() {
        let version = AppVersion(displayName: "Lime Agent", marketingVersion: "1.0.0", build: "1")
        #expect(version.displayText == "Lime Agent 1.0.0（1）· 需要 iOS 26 或更高版本")
    }

    @Test func readsLiveVersionFromAppBundle() {
        let version = AppVersion.live()
        #expect(version.displayName == "Lime Agent")
        #expect(version.marketingVersion == "1.0.0")
        #expect(version.build == "1")
        #expect(version.displayText == "Lime Agent 1.0.0（1）· 需要 iOS 26 或更高版本")
    }
}
