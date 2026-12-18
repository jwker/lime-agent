import Foundation

enum SseParserError: Error, Equatable, Sendable {
    case invalidPayload
}

struct SseParser {
    private var buffer: [UInt8] = []
    private var eventType: String?
    private var dataLines: [String] = []

    mutating func push(_ text: String) throws -> [ChatEvent] {
        buffer.append(contentsOf: text.utf8)
        return try drainLines()
    }

    mutating func finish() throws -> [ChatEvent] {
        var events: [ChatEvent] = []
        if !buffer.isEmpty {
            if buffer.last == 0x0D {
                buffer.removeLast()
            }
            let line = String(decoding: buffer, as: UTF8.self)
            buffer.removeAll(keepingCapacity: true)
            events.append(contentsOf: try processLine(line))
        }
        events.append(contentsOf: try dispatch())
        return events
    }

    private mutating func drainLines() throws -> [ChatEvent] {
        var events: [ChatEvent] = []
        while true {
            var delimiterIndex: Int?
            var scan = 0
            scanLoop: while scan < buffer.count {
                let byte = buffer[scan]
                if byte == 0x0A || byte == 0x0D {
                    if byte == 0x0D, scan == buffer.count - 1 {
                        break scanLoop
                    }
                    delimiterIndex = scan
                    break
                }
                scan += 1
            }
            guard let delimiter = delimiterIndex else { break }

            let lineBytes = buffer[..<delimiter]
            let terminator = buffer[delimiter]
            let consume: Int
            if terminator == 0x0D, delimiter + 1 < buffer.count, buffer[delimiter + 1] == 0x0A {
                consume = delimiter + 2
            } else {
                consume = delimiter + 1
            }
            let line = String(decoding: lineBytes, as: UTF8.self)
            buffer.removeFirst(consume)
            events.append(contentsOf: try processLine(line))
        }
        return events
    }

    private mutating func processLine(_ line: String) throws -> [ChatEvent] {
        if line.isEmpty {
            return try dispatch()
        }
        if line.hasPrefix(":") {
            return []
        }
        let field: String
        var value: String
        if let colon = line.firstIndex(of: ":") {
            field = String(line[..<colon])
            value = String(line[line.index(after: colon)...])
            if value.hasPrefix(" ") {
                value.removeFirst()
            }
        } else {
            field = line
            value = ""
        }
        if field == "event" {
            eventType = value
        } else if field == "data" {
            dataLines.append(value)
        }
        return []
    }

    private mutating func dispatch() throws -> [ChatEvent] {
        let eventType = self.eventType
        let dataLines = self.dataLines
        self.eventType = nil
        self.dataLines = []
        if dataLines.isEmpty {
            return []
        }
        let data = dataLines.joined(separator: "\n")
        guard let raw = data.data(using: .utf8) else {
            throw SseParserError.invalidPayload
        }
        let event: ChatEvent
        do {
            event = try JSONDecoder().decode(ChatEvent.self, from: raw)
        } catch {
            throw SseParserError.invalidPayload
        }
        if let eventType, eventType != event.typeName {
            throw SseParserError.invalidPayload
        }
        return [event]
    }
}
