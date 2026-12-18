import Foundation

struct MarkdownParserEngine {
    let lines: [String]
    let depth: Int
    let allowBlockquotes: Bool
    let parseImages: Bool
    var index = 0

    mutating func parseDocument() throws -> [MarkdownBlock] {
        guard depth <= MarkdownParserLimits.maxNestingDepth else {
            throw MarkdownParseError.nestingTooDeep
        }
        var blocks: [MarkdownBlock] = []
        while index < lines.count {
            if Self.isBlank(lines[index]) {
                index += 1
                continue
            }
            if let block = try parseBlock() {
                blocks.append(block)
            }
        }
        return blocks
    }

    private mutating func parseBlock() throws -> MarkdownBlock? {
        if let heading = try parseHeading() {
            return heading
        }
        if let fence = parseFencedCode() {
            return fence
        }
        if let rule = parseThematicBreak() {
            return rule
        }
        if allowBlockquotes, let quote = try parseBlockquote() {
            return quote
        }
        if let list = try parseList() {
            return list
        }
        return try parseParagraph()
    }

    private mutating func parseHeading() throws -> MarkdownBlock? {
        guard let info = Self.headingInfo(lines[index]) else { return nil }
        index += 1
        let inline = info.content.isEmpty
            ? []
            : try MarkdownInlineParser.parse(info.content, depth: 0, allowsImages: parseImages)
        return .heading(level: info.level, content: inline)
    }

    private mutating func parseFencedCode() -> MarkdownBlock? {
        guard let opening = Self.fenceOpening(lines[index]) else { return nil }
        index += 1
        var codeLines: [String] = []
        while index < lines.count {
            if Self.isClosingFence(
                lines[index],
                marker: opening.marker,
                minLength: opening.length
            ) {
                index += 1
                break
            }
            codeLines.append(lines[index])
            index += 1
        }
        return .codeBlock(
            MarkdownCodeBlock(
                language: opening.language,
                code: codeLines.joined(separator: "\n")
            )
        )
    }

    private mutating func parseThematicBreak() -> MarkdownBlock? {
        guard Self.isThematicBreak(lines[index]) else { return nil }
        index += 1
        return .thematicBreak
    }

    private mutating func parseBlockquote() throws -> MarkdownBlock? {
        var quoteLines: [String] = []
        var scan = index
        while scan < lines.count {
            guard let stripped = Self.stripBlockquoteMarker(lines[scan]) else { break }
            quoteLines.append(stripped)
            scan += 1
        }
        guard !quoteLines.isEmpty else { return nil }
        index = scan
        var innerEngine = MarkdownParserEngine(
            lines: quoteLines,
            depth: depth + 1,
            allowBlockquotes: false,
            parseImages: parseImages
        )
        let inner = try innerEngine.parseDocument()
        return .blockquote(inner)
    }

    private mutating func parseList() throws -> MarkdownBlock? {
        guard let first = Self.listMarker(lines[index]) else { return nil }
        let baseIndent = first.indent
        let ordered = first.isOrdered
        let kind: MarkdownList.Kind = ordered ? .ordered(start: first.start) : .unordered

        var items: [MarkdownListItem] = []
        var currentContent: [String] = []
        var currentNested: [String] = []
        var hasCurrent = false
        var scan = index

        while scan < lines.count {
            let line = lines[scan]

            if Self.isBlank(line) {
                var next = scan + 1
                while next < lines.count, Self.isBlank(lines[next]) {
                    next += 1
                }
                guard next < lines.count else { break }
                if let nextMarker = Self.listMarker(lines[next]) {
                    if nextMarker.indent == baseIndent, nextMarker.isOrdered == ordered {
                        scan = next
                        continue
                    }
                    if nextMarker.indent >= baseIndent + 2, hasCurrent {
                        scan = next
                        continue
                    }
                }
                break
            }

            if let marker = Self.listMarker(line) {
                if marker.indent >= baseIndent + 2 {
                    guard hasCurrent else { break }
                    currentNested.append(line)
                    scan += 1
                    continue
                }
                if marker.indent == baseIndent, marker.isOrdered == ordered {
                    if hasCurrent {
                        items.append(
                            try makeListItem(
                                contentLines: currentContent,
                                nestedLines: currentNested,
                                baseIndent: baseIndent
                            )
                        )
                    }
                    currentContent = [marker.content]
                    currentNested = []
                    hasCurrent = true
                    scan += 1
                    continue
                }
                if marker.indent == baseIndent, marker.isOrdered != ordered {
                    break
                }
                if marker.indent > baseIndent, marker.indent < baseIndent + 2,
                   hasCurrent {
                    currentContent.append(marker.content)
                    scan += 1
                    continue
                }
                break
            }

            guard hasCurrent else { break }

            let indent = Self.indentColumns(line)
            if !currentNested.isEmpty, indent >= baseIndent + 2 {
                currentNested.append(line)
                scan += 1
                continue
            }
            if indent >= baseIndent + 4 {
                currentContent.append(Self.trimLeading(line))
                scan += 1
                continue
            }
            if startsBlock(at: scan) {
                break
            }
            currentContent.append(Self.trimLeading(line))
            scan += 1
        }

        if hasCurrent {
            items.append(
                try makeListItem(
                    contentLines: currentContent,
                    nestedLines: currentNested,
                    baseIndent: baseIndent
                )
            )
        }
        index = scan
        return .list(MarkdownList(kind: kind, items: items))
    }

    private func makeListItem(
        contentLines: [String],
        nestedLines: [String],
        baseIndent: Int
    ) throws -> MarkdownListItem {
        var contentSource = contentLines
        while contentSource.first == "", contentSource.count > 1 {
            contentSource.removeFirst()
        }
        let contentText = contentSource.joined(separator: "\n")
        let content = contentText.isEmpty
            ? []
            : try MarkdownInlineParser.parse(contentText, depth: 0, allowsImages: parseImages)

        var children: [MarkdownBlock] = []
        if !nestedLines.isEmpty {
            let nestedIndent = nestedLines
                .filter { !Self.isBlank($0) }
                .map(Self.indentColumns)
                .min() ?? (baseIndent + 2)
            let dedented = nestedLines.map { Self.dedent($0, by: nestedIndent) }
            var nestedEngine = MarkdownParserEngine(
                lines: dedented,
                depth: depth + 1,
                allowBlockquotes: allowBlockquotes,
                parseImages: parseImages
            )
            children = try nestedEngine.parseDocument()
        }
        return MarkdownListItem(content: content, children: children)
    }

    private mutating func parseParagraph() throws -> MarkdownBlock {
        var collected: [String] = []
        while index < lines.count, !Self.isBlank(lines[index]) {
            if !collected.isEmpty, startsBlock(at: index) {
                break
            }
            collected.append(Self.trimLeading(lines[index]))
            index += 1
        }
        let text = collected.joined(separator: "\n")
        let inline = text.isEmpty
            ? []
            : try MarkdownInlineParser.parse(text, depth: 0, allowsImages: parseImages)
        return .paragraph(inline)
    }

    private func startsBlock(at position: Int) -> Bool {
        let line = lines[position]
        if Self.headingInfo(line) != nil { return true }
        if Self.fenceOpening(line) != nil { return true }
        if Self.isThematicBreak(line) { return true }
        if allowBlockquotes, Self.stripBlockquoteMarker(line) != nil { return true }
        if Self.listMarker(line) != nil { return true }
        return false
    }
}

private extension MarkdownParserEngine {
    struct FenceOpening {
        let marker: Character
        let length: Int
        let language: String?
    }

    struct ListMarker {
        let indent: Int
        let isOrdered: Bool
        let start: Int
        let content: String
    }

    /// Index after up to three leading spaces, or nil when indented four or more.
    static func contentStartIndex(_ chars: [Character]) -> Int? {
        var cursor = 0
        while cursor < chars.count, cursor < 3, chars[cursor] == " " {
            cursor += 1
        }
        if cursor < chars.count, chars[cursor] == " " {
            return nil
        }
        return cursor
    }

    static func isBlank(_ line: String) -> Bool {
        line.allSatisfy { $0 == " " || $0 == "\t" }
    }

    static func trimLeading(_ line: String) -> String {
        let chars = Array(line)
        var cursor = 0
        while cursor < chars.count, chars[cursor] == " " || chars[cursor] == "\t" {
            cursor += 1
        }
        return cursor < chars.count ? String(chars[cursor...]) : ""
    }

    static func indentColumns(_ line: String) -> Int {
        var columns = 0
        for character in line {
            if character == " " {
                columns += 1
            } else if character == "\t" {
                columns += 4
            } else {
                break
            }
        }
        return columns
    }

    static func dedent(_ line: String, by columns: Int) -> String {
        guard columns > 0 else { return line }
        var remaining = columns
        var cursor = line.startIndex
        while cursor < line.endIndex, remaining > 0 {
            let character = line[cursor]
            if character == " " {
                remaining -= 1
            } else if character == "\t" {
                remaining -= 4
            } else {
                break
            }
            cursor = line.index(after: cursor)
        }
        return String(line[cursor...])
    }

    static func headingInfo(_ line: String) -> (level: Int, content: String)? {
        let chars = Array(line)
        guard var cursor = Self.contentStartIndex(chars) else { return nil }
        guard cursor < chars.count, chars[cursor] == "#" else { return nil }

        let hashStart = cursor
        while cursor < chars.count, chars[cursor] == "#" {
            cursor += 1
        }
        let level = cursor - hashStart
        guard (1...6).contains(level) else { return nil }
        guard cursor == chars.count || chars[cursor] == " " || chars[cursor] == "\t" else {
            return nil
        }
        while cursor < chars.count, chars[cursor] == " " || chars[cursor] == "\t" {
            cursor += 1
        }

        var content = cursor < chars.count
            ? String(chars[cursor...]).trimmingCharacters(in: .whitespaces)
            : ""
        let contentChars = Array(content)
        var hashEnd = contentChars.count
        while hashEnd > 0, contentChars[hashEnd - 1] == "#" {
            hashEnd -= 1
        }
        if hashEnd < contentChars.count {
            if hashEnd == 0 {
                content = ""
            } else if contentChars[hashEnd - 1] == " " || contentChars[hashEnd - 1] == "\t" {
                var end = hashEnd
                while end > 0, contentChars[end - 1] == " " || contentChars[end - 1] == "\t" {
                    end -= 1
                }
                content = String(contentChars[..<end])
            }
        }
        return (level, content)
    }

    static func fenceOpening(_ line: String) -> FenceOpening? {
        let chars = Array(line)
        guard var cursor = Self.contentStartIndex(chars) else { return nil }
        guard cursor < chars.count else { return nil }

        let marker = chars[cursor]
        guard marker == "`" || marker == "~" else { return nil }
        let runStart = cursor
        while cursor < chars.count, chars[cursor] == marker {
            cursor += 1
        }
        let length = cursor - runStart
        guard length >= 3 else { return nil }

        let info = cursor < chars.count
            ? String(chars[cursor...]).trimmingCharacters(in: .whitespaces)
            : ""
        if marker == "`", info.contains("`") { return nil }
        let language = info
            .split(whereSeparator: { $0 == " " || $0 == "\t" })
            .first
            .map(String.init)
        return FenceOpening(marker: marker, length: length, language: language)
    }

    static func isClosingFence(
        _ line: String,
        marker: Character,
        minLength: Int
    ) -> Bool {
        let chars = Array(line)
        guard var cursor = Self.contentStartIndex(chars) else { return false }
        var length = 0
        while cursor < chars.count, chars[cursor] == marker {
            length += 1
            cursor += 1
        }
        guard length >= minLength else { return false }
        while cursor < chars.count {
            guard chars[cursor] == " " || chars[cursor] == "\t" else { return false }
            cursor += 1
        }
        return true
    }

    static func isThematicBreak(_ line: String) -> Bool {
        let chars = Array(line)
        guard var cursor = Self.contentStartIndex(chars) else { return false }
        var marker: Character?
        var count = 0
        while cursor < chars.count {
            let character = chars[cursor]
            if character == " " || character == "\t" {
                cursor += 1
                continue
            }
            if marker == nil {
                marker = character
            }
            guard character == marker, character == "*" || character == "-" || character == "_" else {
                return false
            }
            count += 1
            cursor += 1
        }
        return count >= 3
    }

    static func stripBlockquoteMarker(_ line: String) -> String? {
        let chars = Array(line)
        guard var cursor = Self.contentStartIndex(chars) else { return nil }
        guard cursor < chars.count, chars[cursor] == ">" else { return nil }
        cursor += 1
        if cursor < chars.count, chars[cursor] == " " || chars[cursor] == "\t" {
            cursor += 1
        }
        return cursor < chars.count ? String(chars[cursor...]) : ""
    }

    static func listMarker(_ line: String) -> ListMarker? {
        let chars = Array(line)
        var cursor = 0
        var indent = 0
        while cursor < chars.count {
            if chars[cursor] == " " {
                indent += 1
                cursor += 1
            } else if chars[cursor] == "\t" {
                indent += 4
                cursor += 1
            } else {
                break
            }
        }
        guard cursor < chars.count else { return nil }

        let first = chars[cursor]
        var isOrdered = false
        var start = 1

        if first == "-" || first == "*" || first == "+" {
            cursor += 1
        } else if first.isNumber {
            let digitsStart = cursor
            while cursor < chars.count, chars[cursor].isNumber, cursor - digitsStart < 9 {
                cursor += 1
            }
            guard cursor > digitsStart, cursor < chars.count,
                  chars[cursor] == "." || chars[cursor] == ")" else {
                return nil
            }
            guard let number = Int(String(chars[digitsStart..<cursor])) else {
                return nil
            }
            start = number
            isOrdered = true
            cursor += 1
        } else {
            return nil
        }

        guard cursor == chars.count || chars[cursor] == " " || chars[cursor] == "\t" else {
            return nil
        }
        while cursor < chars.count, chars[cursor] == " " || chars[cursor] == "\t" {
            cursor += 1
        }
        let content = cursor < chars.count ? String(chars[cursor...]) : ""
        return ListMarker(
            indent: indent,
            isOrdered: isOrdered,
            start: start,
            content: content
        )
    }
}
