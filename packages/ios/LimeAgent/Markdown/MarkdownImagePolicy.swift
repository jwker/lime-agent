import Foundation

enum MarkdownImageSource: Equatable, Sendable {
    case remote(URL)
    case relative(String)
    case unsupported
}

struct MarkdownImageContext: Equatable, Sendable {
    let alt: String
    let source: String
    let title: String?
    let linkURL: URL?

    init(
        alt: String,
        source: String,
        title: String? = nil,
        linkURL: URL? = nil
    ) {
        self.alt = alt
        self.source = source
        self.title = title
        self.linkURL = linkURL
    }

    init(
        alt: [MarkdownInline],
        source: String,
        title: String?,
        linkURL: URL? = nil
    ) {
        self.init(
            alt: MarkdownInlineText.plainText(for: alt),
            source: source,
            title: title,
            linkURL: linkURL
        )
    }

    init(
        alt: [MarkdownInline],
        source: String,
        title: String?,
        linkDestination: String?,
        resolveLink: (String) -> URL?
    ) {
        self.init(
            alt: alt,
            source: source,
            title: title,
            linkURL: linkDestination.flatMap(resolveLink)
        )
    }

    var tapAction: MarkdownImageTapAction {
        if let linkURL {
            return .openLink(linkURL)
        }
        return .presentViewer
    }
}

enum MarkdownImageTapAction: Equatable, Sendable {
    case openLink(URL)
    case presentViewer
}

enum MarkdownImagePolicy {
    static let fallbackAltText = "图片无法加载"

    static func classify(_ source: String) -> MarkdownImageSource {
        if let url = remoteURL(for: source) {
            return .remote(url)
        }
        if isRelativeSource(source) {
            return .relative(source)
        }
        return .unsupported
    }

    static func remoteURL(for source: String) -> URL? {
        let trimmed = source.trimmingCharacters(in: .whitespacesAndNewlines)
        guard
            !trimmed.isEmpty,
            let url = URL(string: trimmed),
            let scheme = url.scheme?.lowercased(),
            scheme == "http" || scheme == "https",
            let host = url.host,
            !host.isEmpty
        else {
            return nil
        }
        return url
    }

    static func isRelativeSource(_ source: String) -> Bool {
        guard
            !source.isEmpty,
            !source.hasPrefix("/"),
            !source.hasPrefix("#"),
            !source.hasPrefix("?")
        else {
            return false
        }
        return !MarkdownLinkPolicy.hasScheme(source)
    }

    static func fallbackText(alt: String) -> String {
        let trimmed = alt.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? fallbackAltText : alt
    }

    static func fallbackText(for context: MarkdownImageContext) -> String {
        fallbackText(alt: context.alt)
    }

}
