import Foundation
import WebKit

enum WorkspaceHTMLState: Equatable {
    case idle
    case loading
    case loaded
    case failed(LoadFailure)
}

struct WorkspaceHTMLLoadRequest: Equatable, Sendable {
    let id: Int
    let url: URL
}

enum WorkspaceHTMLLoadFailure: Equatable, Sendable {
    case ticketExpired
    case file(LoadFailure)
    case other(LoadFailure)

    static func httpStatus(_ status: Int) -> WorkspaceHTMLLoadFailure? {
        guard status >= 400 else { return nil }
        if status == 401 || status == 403 {
            return .ticketExpired
        }
        let failure = LoadFailure(message: "无法加载页面（HTTP \(status)）。")
        switch status {
        case 400, 404, 410, 413, 415, 422:
            return .file(failure)
        default:
            return .other(failure)
        }
    }

    static func navigationError(_ error: any Error) -> WorkspaceHTMLLoadFailure? {
        guard let urlError = error as? URLError else {
            return .other(LoadFailure(message: "无法加载页面。", hint: error.localizedDescription))
        }
        switch urlError.code {
        case .cancelled:
            return nil
        case .fileDoesNotExist, .fileIsDirectory, .noPermissionsToReadFile:
            return .file(LoadFailure(message: "无法加载页面。"))
        default:
            return .other(LoadFailure(.network))
        }
    }
}

struct WorkspaceHTMLNavigationPolicy: Equatable, Sendable {
    enum Decision: Equatable, Sendable {
        case allow
        case openExternal(URL)
        case cancel
    }

    private let previewScheme: String?
    private let previewHost: String?
    private let previewPort: Int?
    private let previewPathPrefix: String

    init(previewURL: URL) {
        previewScheme = previewURL.scheme?.lowercased()
        previewHost = previewURL.host?.lowercased()
        previewPort = Self.effectivePort(previewURL)
        let path = previewURL.path(percentEncoded: false)
        if let marker = path.range(of: "/workspace/preview/") {
            previewPathPrefix = String(path[..<marker.upperBound])
        } else {
            previewPathPrefix = path
        }
    }

    func decision(for url: URL) -> Decision {
        guard let scheme = url.scheme?.lowercased(), !scheme.isEmpty else {
            return .cancel
        }
        if scheme == "about", url.absoluteString.lowercased() == "about:blank" {
            return .allow
        }
        guard scheme == "http" || scheme == "https" else {
            return .cancel
        }
        let path = url.path(percentEncoded: false)
        guard !Self.hasEscapingPathSegment(path) else {
            return .cancel
        }
        if scheme == previewScheme,
           let host = url.host?.lowercased(),
           host == previewHost,
           Self.effectivePort(url) == previewPort,
           path.hasPrefix(previewPathPrefix) {
            return .allow
        }
        return .openExternal(url)
    }

    private static func hasEscapingPathSegment(_ path: String) -> Bool {
        if path.contains("\\") || path.contains("\0") {
            return true
        }
        return path.split(separator: "/", omittingEmptySubsequences: false)
            .contains { $0 == ".." }
    }

    private static func effectivePort(_ url: URL) -> Int? {
        if let port = url.port {
            return port
        }
        switch url.scheme?.lowercased() {
        case "http":
            return 80
        case "https":
            return 443
        default:
            return nil
        }
    }
}

@MainActor
protocol WorkspaceHTMLCookieStoring: AnyObject {
    func setPreviewCookie(_ cookie: HTTPCookie) async
}

@MainActor
final class WebKitHTMLCookieStore: WorkspaceHTMLCookieStoring {
    private let cookieStore: WKHTTPCookieStore

    init(cookieStore: WKHTTPCookieStore = WKWebsiteDataStore.default().httpCookieStore) {
        self.cookieStore = cookieStore
    }

    func setPreviewCookie(_ cookie: HTTPCookie) async {
        await withCheckedContinuation { continuation in
            cookieStore.setCookie(cookie) {
                continuation.resume()
            }
        }
    }
}
