import Foundation

enum MarkdownParser {
    static func parse(_ text: String, parseImages: Bool = false) -> [MarkdownBlock] {
        let normalized = normalizeLineEndings(text)
        do {
            let lines = normalized
                .split(separator: "\n", omittingEmptySubsequences: false)
                .map(String.init)
            var engine = MarkdownParserEngine(
                lines: lines,
                depth: 0,
                allowBlockquotes: true,
                parseImages: parseImages
            )
            return try engine.parseDocument()
        } catch {
            guard !normalized.isEmpty else { return [] }
            return [.paragraph([.text(normalized)])]
        }
    }

    static func normalizeLineEndings(_ text: String) -> String {
        text
            .replacingOccurrences(of: "\r\n", with: "\n")
            .replacingOccurrences(of: "\r", with: "\n")
    }
}
