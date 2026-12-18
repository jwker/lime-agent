import Foundation

protocol ServerAddressStore: AnyObject {
    var address: String? { get set }
}

final class UserDefaultsServerAddressStore: ServerAddressStore {
    static let defaultKey = "lime.serverAddress"

    private let defaults: UserDefaults
    private let key: String

    init(defaults: UserDefaults = .standard, key: String = defaultKey) {
        self.defaults = defaults
        self.key = key
    }

    var address: String? {
        get {
            guard let value = defaults.string(forKey: key), !value.isEmpty else {
                return nil
            }
            return value
        }
        set {
            if let newValue, !newValue.isEmpty {
                defaults.set(newValue, forKey: key)
            } else {
                defaults.removeObject(forKey: key)
            }
        }
    }
}
