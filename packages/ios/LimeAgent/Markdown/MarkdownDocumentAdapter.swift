import Foundation
import Markdown

enum MarkdownDocumentAdapter {
    private static let parseOptions: ParseOptions = [
        .disableSmartOpts,
        .disableSourcePosOpts,
    ]

    static func parse(_ source: String) throws -> [MarkdownBlock] {
        let codeLines = codeLineIndexes(in: source)
        let escapedFootnotes = escapeFootnoteDefinitions(
            source,
            codeLineIndexes: codeLines
        )
        let prepared = escapeTaskListMarkers(
            escapedFootnotes,
            codeLineIndexes: codeLines
        )
        let document = Document(parsing: prepared, options: parseOptions)
        return try convertBlocks(document.children, depth: 0)
    }

    // MARK: - Blocks

    private static func convertBlocks(
        _ children: MarkupChildren,
        depth: Int
    ) throws -> [MarkdownBlock] {
        guard depth <= MarkdownParserLimits.maxNestingDepth else {
            throw MarkdownParseError.nestingTooDeep
        }
        var blocks: [MarkdownBlock] = []
        for markup in children {
            if let html = markup as? HTMLBlock {
                blocks.append(contentsOf: try convertHTMLBlock(html, depth: depth))
            } else if let block = try convertBlock(markup, depth: depth) {
                blocks.append(block)
            }
        }
        return blocks
    }

    private static func convertBlock(
        _ markup: Markup,
        depth: Int
    ) throws -> MarkdownBlock? {
        if let heading = markup as? Heading {
            let level = min(max(heading.level, 1), 6)
            return .heading(
                level: level,
                content: try convertInlines(heading.children, allowLinks: true, depth: 0)
            )
        }
        if let paragraph = markup as? Paragraph {
            return .paragraph(
                try convertInlines(paragraph.children, allowLinks: true, depth: 0)
            )
        }
        if let list = markup as? UnorderedList {
            return .list(try convertList(
                Array(list.listItems),
                kind: .unordered,
                depth: depth
            ))
        }
        if let list = markup as? OrderedList {
            return .list(try convertList(
                Array(list.listItems),
                kind: .ordered(start: Int(list.startIndex)),
                depth: depth
            ))
        }
        if let quote = markup as? BlockQuote {
            return .blockquote(try convertBlocks(quote.children, depth: depth + 1))
        }
        if let codeBlock = markup as? CodeBlock {
            return .codeBlock(MarkdownCodeBlock(
                language: normalizeLanguage(codeBlock.language),
                code: normalizeCode(codeBlock.code)
            ))
        }
        if markup is ThematicBreak {
            return .thematicBreak
        }
        if let table = markup as? Table {
            return .table(try convertTable(table))
        }
        if let convertible = markup as? PlainTextConvertibleMarkup {
            let text = convertible.plainText
            return text.isEmpty ? nil : .paragraph([.text(text)])
        }
        return nil
    }

    private static func convertList(
        _ items: [ListItem],
        kind: MarkdownList.Kind,
        depth: Int
    ) throws -> MarkdownList {
        var converted: [MarkdownListItem] = []
        converted.reserveCapacity(items.count)
        for item in items {
            let childBlocks = try convertBlocks(item.children, depth: depth + 1)
            converted.append(makeListItem(from: childBlocks, checkbox: item.checkbox))
        }
        return MarkdownList(kind: kind, items: converted)
    }

    private static func makeListItem(
        from blocks: [MarkdownBlock],
        checkbox: Checkbox?
    ) -> MarkdownListItem {
        var content: [MarkdownInline] = []
        var children = blocks
        if case .paragraph(let inline)? = blocks.first {
            content = inline
            children = Array(blocks.dropFirst())
        }
        if let checkbox {
            let marker: String
            switch checkbox {
            case .checked:
                marker = "[x]"
            case .unchecked:
                marker = "[ ]"
            }
            if content.isEmpty {
                content = [.text(marker)]
            } else {
                content = prependText(marker + " ", to: content)
            }
        }
        return MarkdownListItem(content: content, children: children)
    }

    private static func prependText(
        _ prefix: String,
        to inlines: [MarkdownInline]
    ) -> [MarkdownInline] {
        guard !prefix.isEmpty else { return inlines }
        guard let first = inlines.first else { return [.text(prefix)] }
        if case .text(let existing) = first {
            return [.text(prefix + existing)] + inlines.dropFirst()
        }
        return [.text(prefix)] + inlines
    }

    private static func convertTable(_ table: Table) throws -> MarkdownTable {
        let alignments = table.columnAlignments.map { alignment -> MarkdownTableAlignment? in
            guard let alignment else { return nil }
            switch alignment {
            case .left:
                return .left
            case .center:
                return .center
            case .right:
                return .right
            }
        }
        let header = try table.head.cells.map { cell in
            try convertInlines(cell.children, allowLinks: true, depth: 0)
        }
        let rows = try table.body.rows.map { row in
            try row.cells.map { cell in
                try convertInlines(cell.children, allowLinks: true, depth: 0)
            }
        }
        return MarkdownTable(alignments: alignments, header: header, rows: rows)
    }

    private static func convertHTMLBlock(
        _ html: HTMLBlock,
        depth: Int
    ) throws -> [MarkdownBlock] {
        let raw = html.rawHTML
        guard !raw.isEmpty else { return [] }
        let escaped = escapeHTMLTags(in: raw)
        guard escaped != raw else {
            return [.paragraph([.text(normalizeCode(raw))])]
        }
        let document = Document(parsing: escaped, options: parseOptions)
        return try convertBlocks(document.children, depth: depth)
    }

    private static func normalizeCode(_ code: String) -> String {
        var normalized = code
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
        if normalized.hasSuffix("\n") {
            normalized.removeLast()
        }
        return normalized
    }

    private static func normalizeLanguage(_ info: String?) -> String? {
        guard let info else { return nil }
        let trimmed = info.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !trimmed.isEmpty else { return nil }
        guard let first = trimmed.split(whereSeparator: { $0.isWhitespace }).first else {
            return nil
        }
        return String(first)
    }

    // MARK: - Inlines

    private static func convertInlines(
        _ children: MarkupChildren,
        allowLinks: Bool,
        depth: Int
    ) throws -> [MarkdownInline] {
        guard depth <= MarkdownParserLimits.maxNestingDepth else {
            throw MarkdownParseError.nestingTooDeep
        }
        var result: [MarkdownInline] = []
        for markup in children {
            try appendInline(markup, to: &result, allowLinks: allowLinks, depth: depth)
        }
        return result
    }

    private static func appendInline(
        _ markup: Markup,
        to result: inout [MarkdownInline],
        allowLinks: Bool,
        depth: Int
    ) throws {
        if let text = markup as? Text {
            if allowLinks {
                appendLinkifiedText(text.string, to: &result)
            } else {
                appendTextNode(text.string, to: &result)
            }
            return
        }
        if markup is SoftBreak {
            result.append(.softBreak)
            return
        }
        if markup is LineBreak {
            result.append(.hardBreak)
            return
        }
        if let code = markup as? InlineCode {
            result.append(.code(code.code))
            return
        }
        if let emphasis = markup as? Emphasis {
            result.append(.emphasis(
                try convertChildren(of: emphasis, allowLinks: allowLinks, depth: depth)
            ))
            return
        }
        if let strong = markup as? Strong {
            result.append(.strong(
                try convertChildren(of: strong, allowLinks: allowLinks, depth: depth)
            ))
            return
        }
        if let strikethrough = markup as? Strikethrough {
            result.append(.strikethrough(
                try convertChildren(of: strikethrough, allowLinks: allowLinks, depth: depth)
            ))
            return
        }
        if let link = markup as? Link {
            result.append(.link(
                text: try convertChildren(of: link, allowLinks: false, depth: depth),
                destination: MarkdownURLNormalizer.normalizeDestination(
                    link.destination ?? ""
                ),
                title: normalizedTitle(link.title)
            ))
            return
        }
        if let image = markup as? Image {
            result.append(.image(
                alt: try convertChildren(of: image, allowLinks: false, depth: depth),
                source: MarkdownURLNormalizer.normalizeDestination(
                    image.source ?? ""
                ),
                title: normalizedTitle(image.title)
            ))
            return
        }
        if let html = markup as? InlineHTML {
            appendTextNode(html.rawHTML, to: &result)
            return
        }
        if let convertible = markup as? PlainTextConvertibleMarkup {
            appendTextNode(convertible.plainText, to: &result)
            return
        }
        if markup.childCount > 0 {
            let nested = try convertInlines(
                markup.children,
                allowLinks: allowLinks,
                depth: depth + 1
            )
            result.append(contentsOf: nested)
        }
    }

    private static func convertChildren(
        of markup: Markup,
        allowLinks: Bool,
        depth: Int
    ) throws -> [MarkdownInline] {
        try convertInlines(
            markup.children,
            allowLinks: allowLinks,
            depth: depth + 1
        )
    }

    private static func normalizedTitle(_ title: String?) -> String? {
        guard let title, !title.isEmpty else { return nil }
        return title
    }

    private static func appendTextNode(
        _ text: String,
        to result: inout [MarkdownInline]
    ) {
        guard !text.isEmpty else { return }
        if case .text(let existing)? = result.last {
            result[result.count - 1] = .text(existing + text)
        } else {
            result.append(.text(text))
        }
    }

    // MARK: - Bare URL linkify

    private static let bareURLPattern =
        #"(?<![A-Za-z0-9])https?://[^\s<>"'`，。！？；：、）】》」』]+"#

    private static let bareURLRegex = try! NSRegularExpression(pattern: bareURLPattern)

    private static func appendLinkifiedText(
        _ text: String,
        to result: inout [MarkdownInline]
    ) {
        guard !text.isEmpty else { return }
        let fullRange = NSRange(text.startIndex..., in: text)
        let matches = bareURLRegex.matches(in: text, range: fullRange)
        guard !matches.isEmpty else {
            appendTextNode(text, to: &result)
            return
        }
        var cursor = text.startIndex
        for match in matches {
            guard let matchedRange = Range(match.range, in: text) else { continue }
            guard let trimmed = trimBareURL(String(text[matchedRange])) else {
                continue
            }
            let trimmedRange = NSRange(
                location: match.range.location,
                length: trimmed.utf16.count
            )
            guard let urlRange = Range(trimmedRange, in: text) else { continue }
            if cursor < urlRange.lowerBound {
                appendTextNode(String(text[cursor..<urlRange.lowerBound]), to: &result)
            }
            result.append(.link(
                text: [.text(MarkdownURLNormalizer.displayText(trimmed))],
                destination: MarkdownURLNormalizer.normalizeDestination(trimmed),
                title: nil
            ))
            cursor = urlRange.upperBound
        }
        if cursor < text.endIndex {
            appendTextNode(String(text[cursor...]), to: &result)
        }
    }

    private static func trimBareURL(_ candidate: String) -> String? {
        var url = candidate[...]
        while let last = url.last {
            if ".,!?;:".contains(last) {
                url = url.dropLast()
                continue
            }
            if last == ")" || last == "]" || last == "}" {
                let opening: Character
                switch last {
                case ")":
                    opening = "("
                case "]":
                    opening = "["
                default:
                    opening = "{"
                }
                let closingCount = url.reduce(0) { $0 + ($1 == last ? 1 : 0) }
                let openingCount = url.reduce(0) { $0 + ($1 == opening ? 1 : 0) }
                if closingCount > openingCount {
                    url = url.dropLast()
                    continue
                }
            }
            break
        }
        guard let schemeSeparator = url.range(of: "://"),
              schemeSeparator.upperBound < url.endIndex else {
            return nil
        }
        return String(url)
    }

    // MARK: - Preprocessing

    private static let htmlTagStartRegex = try! NSRegularExpression(
        pattern: #"<(?=[!?/]|[A-Za-z][A-Za-z0-9-]*(?:\s|/?>))"#
    )

    private static func escapeHTMLTags(in text: String) -> String {
        let fullRange = NSRange(text.startIndex..., in: text)
        let matches = htmlTagStartRegex.matches(in: text, range: fullRange)
        guard !matches.isEmpty else { return text }
        var result = ""
        result.reserveCapacity(text.count + matches.count * 3)
        var cursor = text.startIndex
        for match in matches {
            guard let range = Range(match.range, in: text) else { continue }
            result.append(contentsOf: text[cursor..<range.lowerBound])
            result.append("&lt;")
            cursor = range.upperBound
        }
        result.append(contentsOf: text[cursor...])
        return result
    }

    private static let blockPrefixTokenPattern =
        #" {0,3}(?:>|[-+*]|\d{1,9}[.)])[ \t]*"#

    private static let footnoteDefinitionRegex = try! NSRegularExpression(
        pattern: #"^((?:"# + blockPrefixTokenPattern + #")*(?: {0,3}))\[\^[^\]]+\]:"#
    )

    private static let taskListMarkerRegex = try! NSRegularExpression(
        pattern: #"^((?:"# + blockPrefixTokenPattern + #")+)\[([ xX])\](?=[ \t]|$)"#
    )

    private static let listMarkerInPrefixRegex = try! NSRegularExpression(
        pattern: #"(?:[-+*]|\d{1,9}[.)])"#
    )

    private static func mapLinesOutsideCode(
        _ source: String,
        codeLineIndexes: Set<Int>,
        _ transform: (String) -> String
    ) -> String {
        var lines = source
            .split(separator: "\n", omittingEmptySubsequences: false)
            .map(String.init)
        for index in lines.indices where !codeLineIndexes.contains(index) {
            lines[index] = transform(lines[index])
        }
        return lines.joined(separator: "\n")
    }

    private static func escapeFootnoteDefinitions(
        _ source: String,
        codeLineIndexes: Set<Int>
    ) -> String {
        mapLinesOutsideCode(source, codeLineIndexes: codeLineIndexes) { line in
            guard let match = footnoteDefinitionRegex.firstMatch(
                in: line,
                range: NSRange(line.startIndex..., in: line)
            ), let prefixRange = Range(match.range(at: 1), in: line) else {
                return line
            }
            return String(line[..<prefixRange.upperBound])
                + "\\"
                + String(line[prefixRange.upperBound...])
        }
    }

    private static func escapeTaskListMarkers(
        _ source: String,
        codeLineIndexes: Set<Int>
    ) -> String {
        mapLinesOutsideCode(source, codeLineIndexes: codeLineIndexes) { line in
            let nsLine = line as NSString
            let fullRange = NSRange(location: 0, length: nsLine.length)
            guard let match = taskListMarkerRegex.firstMatch(
                in: line,
                range: fullRange
            ) else {
                return line
            }
            let prefix = nsLine.substring(with: match.range(at: 1))
            let prefixRange = NSRange(location: 0, length: (prefix as NSString).length)
            // A blockquote-only prefix such as `> [x]` is ordinary text, not a task item.
            guard listMarkerInPrefixRegex.firstMatch(
                in: prefix,
                range: prefixRange
            ) != nil else {
                return line
            }
            let bracketLocation = match.range.location + match.range(at: 1).length
            return nsLine.replacingCharacters(
                in: NSRange(location: bracketLocation, length: 1),
                with: "\\["
            )
        }
    }

    private static func codeLineIndexes(in source: String) -> Set<Int> {
        let document = Document(parsing: source, options: [.disableSmartOpts])
        var lines = Set<Int>()
        var stack: [Markup] = Array(document.children)
        while let markup = stack.popLast() {
            if let codeBlock = markup as? CodeBlock, let range = codeBlock.range {
                let start = range.lowerBound.line
                let end = range.upperBound.line
                if start > 0, start <= end {
                    lines.formUnion((start - 1)...(end - 1))
                }
            }
            stack.append(contentsOf: Array(markup.children))
        }
        return lines
    }
}
