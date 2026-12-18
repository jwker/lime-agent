import Foundation

enum RelativeTime {
    static func format(_ raw: String, now: Date = Date(), calendar: Calendar = .current) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty, let date = parse(trimmed) else {
            return raw
        }

        let elapsed = now.timeIntervalSince(date)
        if abs(elapsed) < 60 {
            return "刚刚"
        }

        if elapsed > 0 {
            if elapsed < 3600 {
                return "\(Int(elapsed / 60)) 分钟前"
            }
            if elapsed < 86400 {
                return "\(Int(elapsed / 3600)) 小时前"
            }
            let days = calendar.dateComponents(
                [.day],
                from: calendar.startOfDay(for: date),
                to: calendar.startOfDay(for: now)
            ).day ?? 0
            if days == 1 {
                return "昨天"
            }
            if days > 1 && days < 7 {
                return "\(days) 天前"
            }
            if days >= 7 && elapsed < 7 * 86400 {
                return "\(Int(elapsed / 86400)) 天前"
            }
        }

        let components = calendar.dateComponents([.year, .month, .day], from: date)
        let currentYear = calendar.component(.year, from: now)
        guard
            let year = components.year,
            let month = components.month,
            let day = components.day
        else {
            return raw
        }
        if year == currentYear {
            return "\(month)月\(day)日"
        }
        return "\(year)年\(month)月\(day)日"
    }

    private static func parse(_ raw: String) -> Date? {
        if let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(raw) {
            return date
        }
        return try? Date.ISO8601FormatStyle().parse(raw)
    }
}
