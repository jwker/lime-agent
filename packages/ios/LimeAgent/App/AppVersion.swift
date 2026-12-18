import Foundation

struct AppVersion: Equatable, Sendable {
    let displayName: String
    let marketingVersion: String
    let build: String

    static func live() -> AppVersion {
        let info = Bundle.main.infoDictionary ?? [:]
        let displayName = info["CFBundleDisplayName"] as? String
            ?? info["CFBundleName"] as? String
            ?? "Lime Agent"
        let marketingVersion = info["CFBundleShortVersionString"] as? String ?? "—"
        let build = info["CFBundleVersion"] as? String ?? "—"
        return AppVersion(displayName: displayName, marketingVersion: marketingVersion, build: build)
    }

    var displayText: String {
        "\(displayName) \(marketingVersion)（\(build)）· 需要 iOS 26 或更高版本"
    }
}
