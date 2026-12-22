import Foundation

enum MarkdownParser {
    /// `parseImages` is retained for call-site compatibility. Images are always
    /// parsed as inline nodes; the renderer decides whether to load them.
    static func parse(_ text: String, parseImages: Bool = false) -> [MarkdownBlock] {
        _ = parseImages
        let normalized = normalizeLineEndings(text)
        do {
            return try MarkdownDocumentAdapter.parse(normalized)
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
