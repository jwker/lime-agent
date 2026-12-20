import Foundation

protocol ServerListStore: AnyObject {
    /// `nil` 表示旧版本的单一服务器数据尚未迁移。
    var serverAddresses: [String]? { get set }
    var activeAddress: String? { get set }
    var lastAddress: String? { get set }
}

final class UserDefaultsServerListStore: ServerListStore {
    static let serversKey = "lime.servers"
    static let activeKey = "lime.activeServer"
    static let lastAddressKey = "lime.lastServerAddress"

    private let defaults: UserDefaults

    init(defaults: UserDefaults = .standard) {
        self.defaults = defaults
    }

    var serverAddresses: [String]? {
        get {
            guard defaults.object(forKey: Self.serversKey) != nil else {
                return nil
            }
            return defaults.stringArray(forKey: Self.serversKey) ?? []
        }
        set {
            if let newValue {
                defaults.set(newValue, forKey: Self.serversKey)
            } else {
                defaults.removeObject(forKey: Self.serversKey)
            }
        }
    }

    var activeAddress: String? {
        get { nonEmpty(defaults.string(forKey: Self.activeKey)) }
        set { setString(newValue, forKey: Self.activeKey) }
    }

    var lastAddress: String? {
        get { nonEmpty(defaults.string(forKey: Self.lastAddressKey)) }
        set { setString(newValue, forKey: Self.lastAddressKey) }
    }

    private func nonEmpty(_ value: String?) -> String? {
        guard let trimmed = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              !trimmed.isEmpty
        else {
            return nil
        }
        return trimmed
    }

    private func setString(_ value: String?, forKey key: String) {
        if let value = nonEmpty(value) {
            defaults.set(value, forKey: key)
        } else {
            defaults.removeObject(forKey: key)
        }
    }
}
