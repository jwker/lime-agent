import Foundation

enum ServerAddress {
    /// Normalizes a user-entered `lime serve` address into a base URL string.
    /// Trims whitespace, defaults to `http://`, strips trailing slashes, and
    /// rejects unsupported schemes, whitespace, or addresses without a host.
    static func normalize(_ raw: String) -> String? {
        var value = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !value.isEmpty else { return nil }
        guard !value.contains(where: \.isWhitespace) else { return nil }

        let lowercased = value.lowercased()
        if lowercased.hasPrefix("http://") || lowercased.hasPrefix("https://") {
            if let separator = value.range(of: "://") {
                value = value[..<separator.lowerBound].lowercased() + value[separator.lowerBound...]
            }
        } else if value.contains("://") {
            return nil
        } else {
            value = "http://" + value
        }

        while value.hasSuffix("/") {
            value.removeLast()
        }

        guard
            let components = URLComponents(string: value),
            let scheme = components.scheme,
            scheme == "http" || scheme == "https",
            let host = components.host,
            !host.isEmpty,
            components.query == nil,
            components.fragment == nil
        else {
            return nil
        }

        return value
    }
}
