import Foundation

struct MarkdownBlockPath: Hashable, Sendable {
    enum Component: Hashable, Sendable {
        case block(Int)
        case blockquote
        case listItem(Int)
    }

    let components: [Component]

    static let root = MarkdownBlockPath(components: [])

    func appending(_ component: Component) -> MarkdownBlockPath {
        MarkdownBlockPath(components: components + [component])
    }
}

struct MarkdownOutlineEntry: Equatable, Identifiable, Sendable {
    let id: String
    let level: Int
    let text: String
}

enum MarkdownOutlineActivation {
    static let threshold: Double = 16

    static func activeID(
        entries: [MarkdownOutlineEntry],
        headingMinY: [String: Double],
        scrollProgress: Double
    ) -> String? {
        guard let first = entries.first else { return nil }
        let limit = scrollProgress + threshold
        var active = first.id
        for entry in entries {
            guard let minY = headingMinY[entry.id] else { continue }
            if minY <= limit {
                active = entry.id
            } else {
                break
            }
        }
        return active
    }
}

enum MarkdownHeadingSlugger {
    private struct HeadingAssignment {
        let path: MarkdownBlockPath
        let slug: String
        let level: Int
        let text: String
    }

    static func slugify(_ text: String) -> String {
        let lowered = text
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .lowercased()
        var filtered = ""
        filtered.reserveCapacity(lowered.count)
        for scalar in lowered.unicodeScalars {
            if scalar == "_"
                || scalar == "-"
                || scalar.properties.isWhitespace
                || isLetterOrNumber(scalar) {
                filtered.unicodeScalars.append(scalar)
            }
        }

        var hyphenated = ""
        hyphenated.reserveCapacity(filtered.count)
        for scalar in filtered.unicodeScalars {
            if scalar.properties.isWhitespace {
                hyphenated.append("-")
            } else {
                hyphenated.unicodeScalars.append(scalar)
            }
        }
        return hyphenated
            .split(separator: "-", omittingEmptySubsequences: true)
            .joined(separator: "-")
    }

    static func headingSlugsInOrder(
        for blocks: [MarkdownBlock]
    ) -> [(path: MarkdownBlockPath, slug: String)] {
        headingAssignments(for: blocks).map { (path: $0.path, slug: $0.slug) }
    }

    static func outline(for blocks: [MarkdownBlock]) -> [MarkdownOutlineEntry] {
        headingAssignments(for: blocks).map {
            MarkdownOutlineEntry(id: $0.slug, level: $0.level, text: $0.text)
        }
    }

    static func outline(in markdown: String) -> [MarkdownOutlineEntry] {
        outline(for: MarkdownParser.parse(markdown, parseImages: true))
    }

    private static func headingAssignments(
        for blocks: [MarkdownBlock]
    ) -> [HeadingAssignment] {
        var counts: [String: Int] = [:]
        var assignments: [HeadingAssignment] = []

        func visit(_ blocks: [MarkdownBlock], basePath: MarkdownBlockPath) {
            for (index, block) in blocks.enumerated() {
                let path = basePath.appending(.block(index))
                switch block {
                case .heading(let level, let content):
                    let text = MarkdownInlineText.plainText(for: content)
                    let baseSlug = slugify(text)
                    guard !baseSlug.isEmpty else { continue }
                    let count = counts[baseSlug, default: 0]
                    counts[baseSlug] = count + 1
                    let slug = count == 0 ? baseSlug : "\(baseSlug)-\(count)"
                    assignments.append(HeadingAssignment(
                        path: path,
                        slug: slug,
                        level: level,
                        text: text.trimmingCharacters(in: .whitespacesAndNewlines)
                    ))
                case .blockquote(let children):
                    visit(children, basePath: path.appending(.blockquote))
                case .list(let list):
                    for (itemIndex, item) in list.items.enumerated() {
                        visit(
                            item.children,
                            basePath: path.appending(.listItem(itemIndex))
                        )
                    }
                case .paragraph, .codeBlock, .thematicBreak, .table:
                    continue
                }
            }
        }

        visit(blocks, basePath: .root)
        return assignments
    }

    static func headingSlugs(for blocks: [MarkdownBlock]) -> [MarkdownBlockPath: String] {
        Dictionary(
            uniqueKeysWithValues: headingSlugsInOrder(for: blocks).map {
                ($0.path, $0.slug)
            }
        )
    }

    static func resolveAnchor(_ anchor: String, in blocks: [MarkdownBlock]) -> String? {
        let slugs = headingSlugsInOrder(for: blocks).map(\.slug)
        if slugs.contains(anchor) {
            return anchor
        }
        let lowered = anchor.lowercased()
        return slugs.first { $0.lowercased() == lowered }
    }

    private static func isLetterOrNumber(_ scalar: Unicode.Scalar) -> Bool {
        switch scalar.properties.generalCategory {
        case .uppercaseLetter,
             .lowercaseLetter,
             .titlecaseLetter,
             .modifierLetter,
             .otherLetter,
             .decimalNumber,
             .letterNumber,
             .otherNumber:
            return true
        default:
            return false
        }
    }
}
