import Foundation
import Testing
@testable import LimeAgent

@Suite("Markdown parity")
struct MarkdownParityTests {
    @Test func fixtureTopLevelIsValid() {
        let fixture = parityFixture
        #expect(fixture.version == 1)
        #expect(!fixture.cases.isEmpty)
        let ids = Set(fixture.cases.map(\.id))
        #expect(ids.count == fixture.cases.count)
        for item in fixture.cases {
            #expect(!item.id.isEmpty)
            #expect(!item.name.isEmpty)
            #expect(!item.markdown.isEmpty || item.id == "empty-input")
        }
    }

    @Test(arguments: parityFixture.cases)
    func matchesSharedFixture(_ item: ParityCase) {
        let blocks = normalizeBlocks(MarkdownParser.parse(item.markdown))
        #expect(blocks == item.blocks, "夹具用例 \(item.id): \(item.name)")
    }
}

let parityFixture: ParityFixture = {
    let testsDirectory = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    let fixtureURL = testsDirectory
        .appendingPathComponent("..", isDirectory: true)
        .appendingPathComponent("..", isDirectory: true)
        .appendingPathComponent("..", isDirectory: true)
        .appendingPathComponent("test-fixtures")
        .appendingPathComponent("markdown-parity")
        .appendingPathComponent("cases.json")
        .standardizedFileURL
    do {
        let data = try Data(contentsOf: fixtureURL)
        return try JSONDecoder().decode(ParityFixture.self, from: data)
    } catch {
        fatalError("无法读取共享 Markdown 夹具 \(fixtureURL.path): \(error)")
    }
}()

private func normalizeBlocks(_ blocks: [MarkdownBlock]) -> [ParityBlock] {
    blocks.map { block in
        switch block {
        case .heading(let level, let content):
            return .heading(level: level, content: normalizeInlines(content))
        case .paragraph(let content):
            return .paragraph(normalizeInlines(content))
        case .list(let list):
            switch list.kind {
            case .unordered:
                return .list(
                    kind: "unordered",
                    start: nil,
                    items: list.items.map(normalizeListItem)
                )
            case .ordered(let start):
                return .list(
                    kind: "ordered",
                    start: start,
                    items: list.items.map(normalizeListItem)
                )
            }
        case .blockquote(let children):
            return .blockquote(normalizeBlocks(children))
        case .codeBlock(let codeBlock):
            return .codeBlock(language: codeBlock.language, code: codeBlock.code)
        case .thematicBreak:
            return .thematicBreak
        case .table(let table):
            return .table(
                align: table.alignments.map { alignment in
                    switch alignment {
                    case .left?:
                        return "left"
                    case .center?:
                        return "center"
                    case .right?:
                        return "right"
                    case nil:
                        return nil
                    }
                },
                header: table.header.map(normalizeInlines),
                rows: table.rows.map { row in row.map(normalizeInlines) }
            )
        }
    }
}

private func normalizeListItem(_ item: MarkdownListItem) -> ParityListItem {
    ParityListItem(
        content: normalizeInlines(item.content),
        children: normalizeBlocks(item.children)
    )
}

private func normalizeInlines(_ inlines: [MarkdownInline]) -> [ParityInline] {
    var result: [ParityInline] = []
    func append(_ node: ParityInline) {
        if case .text(let text) = node {
            guard !text.isEmpty else { return }
            if case .text(let existing)? = result.last {
                result[result.count - 1] = .text(existing + text)
                return
            }
        }
        result.append(node)
    }
    for inline in inlines {
        switch inline {
        case .text(let text):
            append(.text(text))
        case .softBreak:
            append(.softBreak)
        case .hardBreak:
            append(.hardBreak)
        case .code(let code):
            append(.code(code))
        case .emphasis(let children):
            append(.emphasis(normalizeInlines(children)))
        case .strong(let children):
            append(.strong(normalizeInlines(children)))
        case .strikethrough(let children):
            append(.strikethrough(normalizeInlines(children)))
        case .link(let text, let destination, let title):
            append(.link(
                content: normalizeInlines(text),
                destination: destination,
                title: title
            ))
        case .image(let alt, let source, let title):
            append(.image(
                alt: normalizeInlines(alt),
                source: source,
                title: title
            ))
        }
    }
    return result
}

struct ParityFixture: Decodable, Sendable {
    let version: Int
    let cases: [ParityCase]
}

struct ParityCase: Decodable, Sendable {
    let id: String
    let name: String
    let markdown: String
    let blocks: [ParityBlock]
}

struct ParityListItem: Decodable, Equatable, Sendable {
    let content: [ParityInline]
    let children: [ParityBlock]
}

enum ParityInline: Decodable, Equatable, Sendable {
    case text(String)
    case softBreak
    case hardBreak
    case code(String)
    case emphasis([ParityInline])
    case strong([ParityInline])
    case strikethrough([ParityInline])
    case link(content: [ParityInline], destination: String, title: String?)
    case image(alt: [ParityInline], source: String, title: String?)

    private enum CodingKeys: String, CodingKey {
        case type
        case text
        case content
        case alt
        case destination
        case source
        case title
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let type = try container.decode(String.self, forKey: .type)
        switch type {
        case "text":
            self = .text(try container.decode(String.self, forKey: .text))
        case "softBreak":
            self = .softBreak
        case "hardBreak":
            self = .hardBreak
        case "code":
            self = .code(try container.decode(String.self, forKey: .text))
        case "emphasis":
            self = .emphasis(try container.decode([ParityInline].self, forKey: .content))
        case "strong":
            self = .strong(try container.decode([ParityInline].self, forKey: .content))
        case "strikethrough":
            self = .strikethrough(try container.decode([ParityInline].self, forKey: .content))
        case "link":
            self = .link(
                content: try container.decode([ParityInline].self, forKey: .content),
                destination: try container.decode(String.self, forKey: .destination),
                title: try container.decodeIfPresent(String.self, forKey: .title)
            )
        case "image":
            self = .image(
                alt: try container.decode([ParityInline].self, forKey: .alt),
                source: try container.decode(String.self, forKey: .source),
                title: try container.decodeIfPresent(String.self, forKey: .title)
            )
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .type,
                in: container,
                debugDescription: "未知行内类型: \(type)"
            )
        }
    }
}

enum ParityBlock: Decodable, Equatable, Sendable {
    case heading(level: Int, content: [ParityInline])
    case paragraph([ParityInline])
    case list(kind: String, start: Int?, items: [ParityListItem])
    case blockquote([ParityBlock])
    case codeBlock(language: String?, code: String)
    case thematicBreak
    case table(align: [String?], header: [[ParityInline]], rows: [[[ParityInline]]])

    private enum CodingKeys: String, CodingKey {
        case type
        case level
        case content
        case kind
        case start
        case items
        case blocks
        case language
        case code
        case align
        case header
        case rows
    }

    init(from decoder: Decoder) throws {
        let container = try decoder.container(keyedBy: CodingKeys.self)
        let type = try container.decode(String.self, forKey: .type)
        switch type {
        case "heading":
            self = .heading(
                level: try container.decode(Int.self, forKey: .level),
                content: try container.decode([ParityInline].self, forKey: .content)
            )
        case "paragraph":
            self = .paragraph(try container.decode([ParityInline].self, forKey: .content))
        case "list":
            self = .list(
                kind: try container.decode(String.self, forKey: .kind),
                start: try container.decodeIfPresent(Int.self, forKey: .start),
                items: try container.decode([ParityListItem].self, forKey: .items)
            )
        case "blockquote":
            self = .blockquote(try container.decode([ParityBlock].self, forKey: .blocks))
        case "codeBlock":
            self = .codeBlock(
                language: try container.decodeIfPresent(String.self, forKey: .language),
                code: try container.decode(String.self, forKey: .code)
            )
        case "thematicBreak":
            self = .thematicBreak
        case "table":
            self = .table(
                align: try container.decode([String?].self, forKey: .align),
                header: try container.decode([[ParityInline]].self, forKey: .header),
                rows: try container.decode([[[ParityInline]]].self, forKey: .rows)
            )
        default:
            throw DecodingError.dataCorruptedError(
                forKey: .type,
                in: container,
                debugDescription: "未知块类型: \(type)"
            )
        }
    }
}
