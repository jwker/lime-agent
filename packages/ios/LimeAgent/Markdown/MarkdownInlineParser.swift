import Foundation

enum MarkdownInlineParser {
    private struct ParsedLink {
        let text: [MarkdownInline]
        let destination: String
        let endIndex: Int
    }

    private struct Delimiter {
        let character: Character
        var count: Int
        let canOpen: Bool
        let canClose: Bool
    }

    private enum Token {
        case text(String)
        case code(String)
        case lineBreak(isHard: Bool)
        case link([MarkdownInline], String)
        case image([MarkdownInline], String)
        case wrapper(MarkdownInline)
        case delimiter(Delimiter)
    }

    private struct Node {
        var token: Token
        var prev: Int?
        var next: Int?
        var isActive = true
    }

    private static let escapablePunctuation = Set(
        "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~"
    )

    static func parse(_ text: String, depth: Int, allowsImages: Bool = false) throws -> [MarkdownInline] {
        guard depth <= MarkdownParserLimits.maxNestingDepth else {
            throw MarkdownParseError.nestingTooDeep
        }
        guard !text.isEmpty else { return [] }

        var builder = InlineBuilder(chars: Array(text), depth: depth, allowsImages: allowsImages)
        try builder.tokenize()
        builder.resolveDelimiters()
        return builder.inlines()
    }

    private static func isSpecial(_ character: Character) -> Bool {
        switch character {
        case "\n", "\\", "`", "!", "[", "*", "_", "~":
            true
        default:
            false
        }
    }

    private static func appendText(_ text: String, to result: inout [MarkdownInline]) {
        guard !text.isEmpty else { return }
        if case .text(let existing)? = result.last {
            result[result.count - 1] = .text(existing + text)
        } else {
            result.append(.text(text))
        }
    }

    private static func appendInline(
        _ token: Token,
        to result: inout [MarkdownInline]
    ) {
        switch token {
        case .text(let text):
            appendText(text, to: &result)
        case .code(let code):
            result.append(.code(code))
        case .lineBreak(let isHard):
            result.append(isHard ? .hardBreak : .softBreak)
        case .link(let text, let destination):
            result.append(.link(text: text, destination: destination))
        case .image(let alt, let source):
            result.append(.image(alt: alt, source: source))
        case .wrapper(let inline):
            result.append(inline)
        case .delimiter(let delimiter):
            appendText(
                String(repeating: String(delimiter.character), count: delimiter.count),
                to: &result
            )
        }
    }

    private static func countRun(
        _ chars: [Character],
        at start: Int,
        character: Character
    ) -> Int {
        var cursor = start
        while cursor < chars.count, chars[cursor] == character {
            cursor += 1
        }
        return cursor - start
    }

    private static func findCodeSpan(
        _ chars: [Character],
        from start: Int,
        runLength: Int
    ) -> (content: String, endIndex: Int)? {
        var cursor = start
        while cursor < chars.count {
            if chars[cursor] == "`" {
                let run = countRun(chars, at: cursor, character: "`")
                if run == runLength {
                    let raw = String(chars[start..<cursor])
                    return (normalizeCodeSpan(raw), cursor + run)
                }
                cursor += run
            } else {
                cursor += 1
            }
        }
        return nil
    }

    private static func normalizeCodeSpan(_ raw: String) -> String {
        let replaced = raw.replacingOccurrences(of: "\n", with: " ")
        let chars = Array(replaced)
        if chars.count >= 2,
           chars.first == " ",
           chars.last == " ",
           chars.contains(where: { $0 != " " }) {
            return String(chars[1..<(chars.count - 1)])
        }
        return replaced
    }

    private static func parseLink(
        _ chars: [Character],
        at start: Int,
        depth: Int,
        allowsImages: Bool
    ) throws -> ParsedLink? {
        var bracketDepth = 1
        var cursor = start + 1
        var closeBracket: Int?

        while cursor < chars.count {
            let character = chars[cursor]
            if character == "\\" {
                cursor = min(cursor + 2, chars.count)
                continue
            }
            if character == "`" {
                let run = countRun(chars, at: cursor, character: "`")
                if let span = findCodeSpan(chars, from: cursor + run, runLength: run) {
                    cursor = span.endIndex
                } else {
                    cursor += run
                }
                continue
            }
            if character == "[" {
                bracketDepth += 1
            } else if character == "]" {
                bracketDepth -= 1
                if bracketDepth == 0 {
                    closeBracket = cursor
                    break
                }
            }
            cursor += 1
        }

        guard let closeBracket else { return nil }
        guard closeBracket + 1 < chars.count, chars[closeBracket + 1] == "(" else {
            return nil
        }

        cursor = closeBracket + 2
        while cursor < chars.count, chars[cursor] == " " || chars[cursor] == "\t" {
            cursor += 1
        }
        guard cursor < chars.count else { return nil }

        var destination: String
        if chars[cursor] == ")" {
            destination = ""
            cursor += 1
        } else {
            if chars[cursor] == "<" {
                cursor += 1
                var buffer = ""
                var closed = false
                while cursor < chars.count {
                    let character = chars[cursor]
                    if character == "\n" || character == "<" { return nil }
                    if character == "\\", cursor + 1 < chars.count,
                       escapablePunctuation.contains(chars[cursor + 1]) {
                        buffer.append(chars[cursor + 1])
                        cursor += 2
                        continue
                    }
                    if character == ">" {
                        closed = true
                        cursor += 1
                        break
                    }
                    buffer.append(character)
                    cursor += 1
                }
                guard closed else { return nil }
                destination = buffer
            } else {
                var buffer = ""
                var parenDepth = 0
                var reachedBoundary = false
                while cursor < chars.count {
                    let character = chars[cursor]
                    if character == "\\", cursor + 1 < chars.count,
                       escapablePunctuation.contains(chars[cursor + 1]) {
                        buffer.append(chars[cursor + 1])
                        cursor += 2
                        continue
                    }
                    if character == " " || character == "\t" || character == "\n" {
                        reachedBoundary = true
                        break
                    }
                    if character == "(" {
                        parenDepth += 1
                        buffer.append(character)
                        cursor += 1
                        continue
                    }
                    if character == ")" {
                        if parenDepth == 0 {
                            reachedBoundary = true
                            break
                        }
                        parenDepth -= 1
                        buffer.append(character)
                        cursor += 1
                        continue
                    }
                    buffer.append(character)
                    cursor += 1
                }
                guard reachedBoundary else { return nil }
                destination = buffer
            }

            while cursor < chars.count,
                  chars[cursor] == " " || chars[cursor] == "\t" || chars[cursor] == "\n" {
                cursor += 1
            }
            guard cursor < chars.count else { return nil }

            if chars[cursor] == ")" {
                cursor += 1
            } else {
                let opener = chars[cursor]
                let closer: Character
                switch opener {
                case "\"":
                    closer = "\""
                case "'":
                    closer = "'"
                case "(":
                    closer = ")"
                default:
                    return nil
                }
                cursor += 1
                var closedTitle = false
                while cursor < chars.count {
                    let character = chars[cursor]
                    if character == "\\", cursor + 1 < chars.count {
                        cursor = min(cursor + 2, chars.count)
                        continue
                    }
                    if character == closer {
                        cursor += 1
                        closedTitle = true
                        break
                    }
                    cursor += 1
                }
                guard closedTitle else { return nil }
                while cursor < chars.count,
                      chars[cursor] == " " || chars[cursor] == "\t" || chars[cursor] == "\n" {
                    cursor += 1
                }
                guard cursor < chars.count, chars[cursor] == ")" else { return nil }
                cursor += 1
            }
        }

        let labelSource = String(chars[(start + 1)..<closeBracket])
        let label = labelSource.isEmpty
            ? []
            : try parse(labelSource, depth: depth + 1, allowsImages: allowsImages)
        return ParsedLink(text: label, destination: destination, endIndex: cursor)
    }

    private struct InlineBuilder {
        let chars: [Character]
        let depth: Int
        let allowsImages: Bool

        private var nodes: [Node] = []
        private var head: Int?
        private var tail: Int?
        private var delimiterIndices: [Int] = []

        init(chars: [Character], depth: Int, allowsImages: Bool) {
            self.chars = chars
            self.depth = depth
            self.allowsImages = allowsImages
        }

        private mutating func append(_ token: Token) {
            let id = nodes.count
            nodes.append(Node(token: token, prev: tail, next: nil))
            if let tail {
                nodes[tail].next = id
            } else {
                head = id
            }
            tail = id
            if case .delimiter = token {
                delimiterIndices.append(id)
            }
        }

        private mutating func appendText(_ text: String) {
            guard !text.isEmpty else { return }
            if let tail, case .text(let existing) = nodes[tail].token {
                nodes[tail].token = .text(existing + text)
            } else {
                append(.text(text))
            }
        }

        private mutating func removeNode(_ id: Int) {
            nodes[id].isActive = false
            let prev = nodes[id].prev
            let next = nodes[id].next
            if let prev {
                nodes[prev].next = next
            } else {
                head = next
            }
            if let next {
                nodes[next].prev = prev
            } else {
                tail = prev
            }
            nodes[id].prev = nil
            nodes[id].next = nil
        }

        private mutating func trimTrailingSpaces() {
            guard let tail, case .text(let text) = nodes[tail].token else { return }
            var trimmed = text
            while trimmed.last == " " || trimmed.last == "\t" {
                trimmed.removeLast()
            }
            if trimmed.isEmpty {
                removeNode(tail)
            } else {
                nodes[tail].token = .text(trimmed)
            }
        }

        private mutating func removeTrailingCharacter(_ character: Character) {
            guard let tail, case .text(let text) = nodes[tail].token,
                  text.last == character else {
                return
            }
            var updated = text
            updated.removeLast()
            if updated.isEmpty {
                removeNode(tail)
            } else {
                nodes[tail].token = .text(updated)
            }
        }

        private mutating func handleLineBreak(at index: Int) {
            var spaces = 0
            var scan = index - 1
            while scan >= 0, chars[scan] == " " || chars[scan] == "\t" {
                spaces += 1
                scan -= 1
            }
            var backslashes = 0
            while scan >= 0, chars[scan] == "\\" {
                backslashes += 1
                scan -= 1
            }

            trimTrailingSpaces()
            if spaces >= 2 {
                append(.lineBreak(isHard: true))
            } else if spaces == 0, backslashes % 2 == 1 {
                removeTrailingCharacter("\\")
                append(.lineBreak(isHard: true))
            } else {
                append(.lineBreak(isHard: false))
            }
        }

        private static func makeDelimiter(
            _ character: Character,
            runLength: Int,
            start: Int,
            chars: [Character]
        ) -> Delimiter {
            let before: Character? = start > 0 ? chars[start - 1] : nil
            let afterIndex = start + runLength
            let after: Character? = afterIndex < chars.count ? chars[afterIndex] : nil

            let leftFlanking = !(after?.isWhitespace ?? true)
            let rightFlanking = !(before?.isWhitespace ?? true)
            var canOpen = leftFlanking
            var canClose = rightFlanking

            if character == "_" {
                if let before, before.isLetter || before.isNumber {
                    canOpen = false
                }
                if let after, after.isLetter || after.isNumber {
                    canClose = false
                }
            }
            return Delimiter(
                character: character,
                count: runLength,
                canOpen: canOpen,
                canClose: canClose
            )
        }

        mutating func tokenize() throws {
            var cursor = 0
            while cursor < chars.count {
                let character = chars[cursor]

                switch character {
                case "\n":
                    handleLineBreak(at: cursor)
                    cursor += 1
                case "\\":
                    if cursor + 1 < chars.count,
                       MarkdownInlineParser.escapablePunctuation.contains(chars[cursor + 1]) {
                        appendText(String(chars[cursor + 1]))
                        cursor += 2
                    } else {
                        appendText("\\")
                        cursor += 1
                    }
                case "`":
                    let run = MarkdownInlineParser.countRun(chars, at: cursor, character: "`")
                    if let span = MarkdownInlineParser.findCodeSpan(
                        chars,
                        from: cursor + run,
                        runLength: run
                    ) {
                        append(.code(span.content))
                        cursor = span.endIndex
                    } else {
                        appendText(String(repeating: "`", count: run))
                        cursor += run
                    }
                case "!":
                    if cursor + 1 < chars.count,
                       chars[cursor + 1] == "[",
                       let link = try MarkdownInlineParser.parseLink(
                        chars,
                        at: cursor + 1,
                        depth: depth,
                        allowsImages: allowsImages
                       ) {
                        if allowsImages {
                            append(.image(link.text, link.destination))
                        } else {
                            // Image syntax is unsupported in chat; keep the source as literal,
                            // readable text instead of loading remote content.
                            appendText(String(chars[cursor..<link.endIndex]))
                        }
                        cursor = link.endIndex
                    } else {
                        appendText("!")
                        cursor += 1
                    }
                case "[":
                    if let link = try MarkdownInlineParser.parseLink(
                        chars,
                        at: cursor,
                        depth: depth,
                        allowsImages: allowsImages
                    ) {
                        append(.link(link.text, link.destination))
                        cursor = link.endIndex
                    } else {
                        appendText("[")
                        cursor += 1
                    }
                case "*", "_", "~":
                    let run = MarkdownInlineParser.countRun(
                        chars,
                        at: cursor,
                        character: character
                    )
                    if character == "~" ? run == 2 : (1...3).contains(run) {
                        append(
                            .delimiter(
                                Self.makeDelimiter(
                                    character,
                                    runLength: run,
                                    start: cursor,
                                    chars: chars
                                )
                            )
                        )
                    } else {
                        appendText(String(repeating: String(character), count: run))
                    }
                    cursor += run
                default:
                    let start = cursor
                    cursor += 1
                    while cursor < chars.count,
                          !MarkdownInlineParser.isSpecial(chars[cursor]) {
                        cursor += 1
                    }
                    appendText(String(chars[start..<cursor]))
                }
            }
            trimTrailingSpaces()
        }

        mutating func resolveDelimiters() {
            var openerStacks: [Character: [Int]] = [:]

            for id in delimiterIndices where nodes[id].isActive {
                guard case .delimiter(var delimiter) = nodes[id].token else { continue }

                if delimiter.canClose {
                    while delimiter.count > 0 {
                        guard let openerId = topOpener(
                            for: delimiter.character,
                            in: &openerStacks
                        ) else {
                            break
                        }
                        guard case .delimiter(var opener) = nodes[openerId].token else {
                            break
                        }

                        let use: Int
                        if delimiter.character == "~" {
                            guard opener.count >= 2, delimiter.count >= 2 else { break }
                            use = 2
                        } else {
                            use = (opener.count >= 2 && delimiter.count >= 2) ? 2 : 1
                        }

                        let inner = inlineContent(between: openerId, and: id)
                        let wrapped: MarkdownInline
                        if delimiter.character == "~" {
                            wrapped = .strikethrough(inner)
                        } else if use == 2 {
                            wrapped = .strong(inner)
                        } else {
                            wrapped = .emphasis(inner)
                        }

                        let wrapperId = nodes.count
                        nodes.append(
                            Node(token: .wrapper(wrapped), prev: openerId, next: id)
                        )
                        nodes[openerId].next = wrapperId
                        nodes[id].prev = wrapperId

                        opener.count -= use
                        if opener.count == 0 {
                            removeNode(openerId)
                        } else {
                            nodes[openerId].token = .delimiter(opener)
                        }

                        delimiter.count -= use
                        if delimiter.count == 0 {
                            removeNode(id)
                            break
                        }
                        nodes[id].token = .delimiter(delimiter)
                    }
                }

                if delimiter.count > 0, nodes[id].isActive, delimiter.canOpen {
                    openerStacks[delimiter.character, default: []].append(id)
                }
            }
        }

        private func topOpener(
            for character: Character,
            in stacks: inout [Character: [Int]]
        ) -> Int? {
            var stack = stacks[character] ?? []
            while let top = stack.last {
                guard nodes[top].isActive,
                      case .delimiter(let opener) = nodes[top].token,
                      opener.count > 0,
                      opener.canOpen else {
                    stack.removeLast()
                    continue
                }
                break
            }
            stacks[character] = stack
            return stack.last
        }

        private mutating func inlineContent(
            between openerId: Int,
            and closerId: Int
        ) -> [MarkdownInline] {
            var result: [MarkdownInline] = []
            var cursor = nodes[openerId].next
            while let current = cursor, current != closerId {
                let next = nodes[current].next
                MarkdownInlineParser.appendInline(nodes[current].token, to: &result)
                nodes[current].isActive = false
                nodes[current].prev = nil
                nodes[current].next = nil
                cursor = next
            }
            return result
        }

        func inlines() -> [MarkdownInline] {
            var result: [MarkdownInline] = []
            var cursor = head
            while let id = cursor {
                MarkdownInlineParser.appendInline(nodes[id].token, to: &result)
                cursor = nodes[id].next
            }
            return result
        }
    }
}
