import Foundation
import UIKit

struct MarkdownCodeBlockPresentation: Equatable, Sendable {
    let languageLabel: String
    let copyText: String

    init(_ block: MarkdownCodeBlock) {
        let language = block.language?
            .trimmingCharacters(in: .whitespacesAndNewlines)
            .split(whereSeparator: \.isWhitespace)
            .first
            .map(String.init) ?? ""
        languageLabel = language.isEmpty ? "text" : language
        copyText = block.code
    }
}

enum MarkdownCodeBlockCopyFeedback {
    static let resetDelay: Duration = .seconds(1.5)
    static let idleTitle = "复制"
    static let copiedTitle = "已复制"
    static let idleAccessibilityLabel = "复制代码"
    static let copiedAccessibilityLabel = "已复制"
    static let announcement = "已复制"
}

@MainActor
enum MarkdownCodeBlockCopy {
    static func copy(
        _ presentation: MarkdownCodeBlockPresentation,
        to pasteboard: UIPasteboard = .general
    ) {
        pasteboard.string = presentation.copyText
    }
}
