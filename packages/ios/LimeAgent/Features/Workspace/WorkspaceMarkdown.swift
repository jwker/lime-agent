import Foundation

struct WorkspaceMarkdownImage: Equatable, Sendable {
    let path: String
    let previewUrl: String
}

enum WorkspaceMarkdownLink: Equatable, Sendable {
    case workspace(path: String)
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
}

enum WorkspaceMarkdownURLAction: Equatable, Sendable {
    case openFile(path: String)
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
        case .unhandled:
            return nil
        }
    }

    static func action(for url: URL) -> WorkspaceMarkdownURLAction {
        if let path = WorkspaceMarkdownURL.filePath(from: url) {
            return .openFile(path: path)
        }
        guard MarkdownLinkPolicy.isAllowed(url) else { return .ignore }
        return .openExternal(url)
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
            !isExternalReference(source),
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
        if destination.isEmpty || destination.hasPrefix("#") {
            return .unhandled
        }
        if let url = MarkdownLinkPolicy.externalURL(for: destination) {
            return .external(url)
        }
        if isExternalReference(destination) {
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
                // Only top-level images are rendered as images; nested images
                // inside emphasis or links remain inline text and are not fetched.
                guard case .image(_, let source, _) = inline else { continue }
                guard let target = resolveImage(
                    baseFilePath: baseFilePath,
                    source: source,
                    agentId: agentId
                ) else {
                    continue
                }
                guard seen.insert(target.path).inserted else { continue }
                targets.append(target)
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

    private static func isExternalReference(_ value: String) -> Bool {
        if value.hasPrefix("//") {
            return true
        }
        guard let colon = value.firstIndex(of: ":") else { return false }
        let scheme = value[..<colon]
        guard let first = scheme.unicodeScalars.first, isASCIIAlpha(first) else {
            return false
        }
        return scheme.unicodeScalars.allSatisfy { scalar in
            isASCIIAlpha(scalar)
                || (48...57).contains(scalar.value)
                || scalar.value == 43
                || scalar.value == 45
                || scalar.value == 46
        }
    }

    private static func isASCIIAlpha(_ scalar: Unicode.Scalar) -> Bool {
        (65...90).contains(scalar.value) || (97...122).contains(scalar.value)
    }
}
