import Foundation

enum MarkdownParseError: Error {
    case nestingTooDeep
}

enum MarkdownParserLimits {
    static let maxNestingDepth = 24
}

enum MarkdownTableAlignment: Equatable, Sendable {
    case left
    case center
    case right
}

indirect enum MarkdownInline: Equatable, Sendable {
    case text(String)
    case softBreak
    case hardBreak
    case code(String)
    case emphasis([MarkdownInline])
    case strong([MarkdownInline])
    case strikethrough([MarkdownInline])
    case link(text: [MarkdownInline], destination: String, title: String? = nil)
    case image(alt: [MarkdownInline], source: String, title: String? = nil)
}

indirect enum MarkdownBlock: Equatable, Sendable {
    case heading(level: Int, content: [MarkdownInline])
    case paragraph([MarkdownInline])
    case list(MarkdownList)
    case blockquote([MarkdownBlock])
    case codeBlock(MarkdownCodeBlock)
    case thematicBreak
    case table(MarkdownTable)
}

struct MarkdownList: Equatable, Sendable {
    enum Kind: Equatable, Sendable {
        case unordered
        case ordered(start: Int)
    }

    let kind: Kind
    let items: [MarkdownListItem]
}

struct MarkdownListItem: Equatable, Sendable {
    let content: [MarkdownInline]
    let children: [MarkdownBlock]
}

struct MarkdownCodeBlock: Equatable, Sendable {
    let language: String?
    let code: String
}

struct MarkdownTable: Equatable, Sendable {
    let alignments: [MarkdownTableAlignment?]
    let header: [[MarkdownInline]]
    let rows: [[[MarkdownInline]]]
}
