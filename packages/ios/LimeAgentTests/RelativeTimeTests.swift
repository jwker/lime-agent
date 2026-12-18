import Foundation
import Testing
@testable import LimeAgent

@Suite("RelativeTime")
struct RelativeTimeTests {
    private let calendar: Calendar = {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
        return calendar
    }()

    private func format(_ raw: String) -> String {
        RelativeTime.format(raw, now: date("2026-12-18T12:00:00.000Z"), calendar: calendar)
    }

    private func date(_ iso: String) -> Date {
        if let date = try? Date.ISO8601FormatStyle(includingFractionalSeconds: true).parse(iso) {
            return date
        }
        return (try? Date.ISO8601FormatStyle().parse(iso)) ?? Date(timeIntervalSince1970: 0)
    }

    @Test func underOneMinuteShowsJustNow() {
        #expect(format("2026-12-18T11:59:30.000Z") == "刚刚")
        #expect(format("2026-12-18T11:59:59.000Z") == "刚刚")
        #expect(format("2026-12-18T12:00:00.000Z") == "刚刚")
    }

    @Test func underOneHourShowsMinutesAgo() {
        #expect(format("2026-12-18T11:59:00.000Z") == "1 分钟前")
        #expect(format("2026-12-18T11:05:00.000Z") == "55 分钟前")
        #expect(format("2026-12-18T11:00:30.000Z") == "59 分钟前")
    }

    @Test func underOneDayShowsHoursAgo() {
        #expect(format("2026-12-18T10:00:00.000Z") == "2 小时前")
        #expect(format("2026-12-18T09:15:00.000Z") == "2 小时前")
        #expect(format("2026-12-17T12:30:00.000Z") == "23 小时前")
    }

    @Test func previousCalendarDayShowsYesterday() {
        #expect(format("2026-12-17T08:00:00.000Z") == "昨天")
    }

    @Test func withinAWeekShowsDaysAgo() {
        #expect(format("2026-12-16T10:00:00.000Z") == "2 天前")
        #expect(format("2026-12-12T12:00:00.000Z") == "6 天前")
    }

    @Test func lateInDaySixDaysAgoStillShowsDaysAgo() {
        let now = date("2026-12-18T00:30:00.000Z")
        #expect(RelativeTime.format("2026-12-11T01:30:00.000Z", now: now, calendar: calendar) == "6 天前")
        #expect(RelativeTime.format("2026-12-11T00:30:00.000Z", now: now, calendar: calendar) == "12月11日")
    }

    @Test func sameYearOlderShowsMonthAndDay() {
        #expect(format("2026-12-11T12:00:00.000Z") == "12月11日")
        #expect(format("2026-01-05T00:00:00.000Z") == "1月5日")
    }

    @Test func previousYearShowsYearMonthAndDay() {
        #expect(format("2025-12-16T00:00:00.000Z") == "2025年12月16日")
    }

    @Test func parsesTimestampWithoutFractionalSeconds() {
        #expect(format("2026-12-16T10:00:00Z") == "2 天前")
    }

    @Test func invalidTimestampFallsBackToRawString() {
        #expect(format("not-a-date") == "not-a-date")
        #expect(format("") == "")
    }
}
