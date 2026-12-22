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

enum MarkdownHeadingSlugger {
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
        var counts: [String: Int] = [:]
        var assignments: [(path: MarkdownBlockPath, slug: String)] = []

        func visit(_ blocks: [MarkdownBlock], basePath: MarkdownBlockPath) {
            for (index, block) in blocks.enumerated() {
                let path = basePath.appending(.block(index))
                switch block {
                case .heading(_, let content):
                    let baseSlug = slugify(MarkdownInlineText.plainText(for: content))
                    guard !baseSlug.isEmpty else { continue }
                    let count = counts[baseSlug, default: 0]
                    counts[baseSlug] = count + 1
                    let slug = count == 0 ? baseSlug : "\(baseSlug)-\(count)"
                    assignments.append((path: path, slug: slug))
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
