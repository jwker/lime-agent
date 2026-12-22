import Foundation

struct WorkspaceMarkdownImage: Equatable, Sendable {
    let path: String
    let previewUrl: String
}

enum WorkspaceMarkdownLink: Equatable, Sendable {
    case workspace(path: String)
    case anchor(id: String)
    case external(URL)
    case unhandled
}

enum WorkspaceMarkdownURL {
    private static let scheme = "lime-workspace"

    static func fileURL(path: String) -> URL? {
        var components = URLComponents()
        components.scheme = scheme
        components.host = "file"
        components.queryItems = [URLQueryItem(name: "path", value: path)]
        return components.url
    }

    static func filePath(from url: URL) -> String? {
        guard url.scheme == scheme, url.host == "file" else { return nil }
        guard
            let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
            let item = components.queryItems?.first(where: { $0.name == "path" }),
            let path = item.value,
            !path.isEmpty
        else {
            return nil
        }
        return path
    }

    static func anchorURL(id: String) -> URL? {
        var components = URLComponents()
        components.scheme = scheme
        components.host = "anchor"
        components.queryItems = [URLQueryItem(name: "id", value: id)]
        return components.url
    }

    static func anchorId(from url: URL) -> String? {
        guard url.scheme == scheme, url.host == "anchor" else { return nil }
        guard
            let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
            let item = components.queryItems?.first(where: { $0.name == "id" }),
            let id = item.value,
            !id.isEmpty
        else {
            return nil
        }
        return id
    }
}

enum WorkspaceMarkdownURLAction: Equatable, Sendable {
    case openFile(path: String)
    case scrollToAnchor(id: String)
    case openExternal(URL)
    case ignore
}

enum WorkspaceMarkdownNavigation {
    static func url(baseFilePath: String, destination: String) -> URL? {
        switch WorkspaceMarkdownResolver.resolveLink(
            baseFilePath: baseFilePath,
            destination: destination
        ) {
        case .external(let url):
            return url
        case .workspace(let path):
            return WorkspaceMarkdownURL.fileURL(path: path)
        case .anchor(let id):
            return WorkspaceMarkdownURL.anchorURL(id: id)
        case .unhandled:
            return nil
        }
    }

    static func action(for url: URL) -> WorkspaceMarkdownURLAction {
        if let id = WorkspaceMarkdownURL.anchorId(from: url) {
            return .scrollToAnchor(id: id)
        }
        if let path = WorkspaceMarkdownURL.filePath(from: url) {
            return .openFile(path: path)
        }
        guard MarkdownLinkPolicy.isAllowed(url) else { return .ignore }
        return .openExternal(url)
    }
}


enum WorkspaceMarkdownAnchorNavigation {
    static func scrollToAnchor(
        anchorID: String,
        in markdown: String,
        using scroll: (String) -> Void
    ) -> Bool {
        let blocks = MarkdownParser.parse(markdown, parseImages: true)
        guard let slug = MarkdownHeadingSlugger.resolveAnchor(anchorID, in: blocks) else {
            return false
        }
        scroll(slug)
        return true
    }
}

enum WorkspaceMarkdownResolver {
    static func resolveImage(
        baseFilePath: String,
        source: String,
        agentId: String
    ) -> WorkspaceMarkdownImage? {
        guard
            !source.isEmpty,
            !MarkdownLinkPolicy.isExternalReference(source),
            !source.hasPrefix("/")
        else {
            return nil
        }
        let target = relativeTargetPath(source)
        guard
            !target.isEmpty,
            let path = resolveWorkspacePath(baseFilePath: baseFilePath, target: target)
        else {
            return nil
        }
        return WorkspaceMarkdownImage(
            path: path,
            previewUrl: previewUrl(agentId: agentId, path: path)
        )
    }

    static func resolveLink(
        baseFilePath: String,
        destination: String
    ) -> WorkspaceMarkdownLink {
        if destination.isEmpty {
            return .unhandled
        }
        if destination.hasPrefix("#") {
            let raw = String(destination.dropFirst())
            guard !raw.isEmpty else { return .unhandled }
            let decoded = raw.removingPercentEncoding ?? raw
            guard !decoded.isEmpty else { return .unhandled }
            return .anchor(id: decoded)
        }
        if let url = MarkdownLinkPolicy.externalURL(for: destination) {
            return .external(url)
        }
        if MarkdownLinkPolicy.isExternalReference(destination) {
            return .unhandled
        }
        if destination.hasPrefix("/") || destination.hasPrefix("?") {
            return .unhandled
        }
        let target = relativeTargetPath(destination)
        guard
            !target.isEmpty,
            let path = resolveWorkspacePath(baseFilePath: baseFilePath, target: target)
        else {
            return .unhandled
        }
        return .workspace(path: path)
    }

    static func resolveWorkspacePath(
        baseFilePath: String,
        target: String
    ) -> String? {
        guard let decoded = target.removingPercentEncoding else { return nil }
        guard
            !decoded.isEmpty,
            !decoded.hasPrefix("/"),
            !decoded.contains("\\"),
            !decoded.contains("\0")
        else {
            return nil
        }
        var segments = baseFilePath
            .split(separator: "/", omittingEmptySubsequences: false)
            .dropLast()
            .map(String.init)
            .filter { !$0.isEmpty }
        for segment in decoded.split(separator: "/", omittingEmptySubsequences: false) {
            if segment.isEmpty || segment == "." {
                continue
            }
            if segment == ".." {
                guard !segments.isEmpty else { return nil }
                segments.removeLast()
                continue
            }
            segments.append(String(segment))
        }
        return segments.isEmpty ? nil : segments.joined(separator: "/")
    }

    static func previewUrl(agentId: String, path: String) -> String {
        let encodedAgent = LimeClient.encodeURIComponent(agentId)
        let encodedPath = path
            .split(separator: "/", omittingEmptySubsequences: false)
            .map { LimeClient.encodeURIComponent(String($0)) }
            .joined(separator: "/")
        return "/api/agents/\(encodedAgent)/workspace/preview/\(encodedPath)"
    }

    static func imageTargets(
        in markdown: String,
        baseFilePath: String,
        agentId: String
    ) -> [WorkspaceMarkdownImage] {
        let blocks = MarkdownParser.parse(markdown, parseImages: true)
        var targets: [WorkspaceMarkdownImage] = []
        var seen: Set<String> = []

        func collect(_ inlines: [MarkdownInline]) {
            for inline in inlines {
                switch inline {
                case .image(_, let source, _):
                    guard let target = resolveImage(
                        baseFilePath: baseFilePath,
                        source: source,
                        agentId: agentId
                    ) else {
                        continue
                    }
                    guard seen.insert(target.path).inserted else { continue }
                    targets.append(target)
                case .emphasis(let children),
                     .strong(let children),
                     .strikethrough(let children),
                     .link(let children, _, _):
                    collect(children)
                case .text, .softBreak, .hardBreak, .code:
                    continue
                }
            }
        }

        func collect(_ blocks: [MarkdownBlock]) {
            for block in blocks {
                switch block {
                case .heading(_, let content):
                    collect(content)
                case .paragraph(let content):
                    collect(content)
                case .list(let list):
                    for item in list.items {
                        collect(item.content)
                        collect(item.children)
                    }
                case .blockquote(let children):
                    collect(children)
                case .table(let table):
                    for row in [table.header] + table.rows {
                        for cell in row {
                            collect(cell)
                        }
                    }
                case .codeBlock, .thematicBreak:
                    continue
                }
            }
        }

        collect(blocks)
        return targets
    }

    private static func relativeTargetPath(_ raw: String) -> String {
        guard let separator = raw.firstIndex(where: { $0 == "?" || $0 == "#" }) else {
            return raw
        }
        return String(raw[..<separator])
    }
}
