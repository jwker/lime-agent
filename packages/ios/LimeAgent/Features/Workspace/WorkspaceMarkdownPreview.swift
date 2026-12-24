import SwiftUI
import UIKit

struct WorkspaceMarkdownPreview: View {
    static let markdownSurface: MarkdownSurface = .workspaceDocument
    static let scrollCoordinateSpace = "workspace-markdown-scroll"

    let agentId: String
    let agentName: String
    let metadata: WorkspaceFileMetadata
    let content: String
    let model: WorkspaceFileModel
    let home: HomeModel
    let onScrollToAnchor: (String) -> Void

    var body: some View {
        MarkdownView(
            text: content,
            surface: Self.markdownSurface,
            options: MarkdownRenderOptions(
                parseImages: true,
                assignHeadingAnchors: true,
                headingFrameCoordinateSpace: Self.scrollCoordinateSpace,
                remoteImageLoader: home.connection.remoteImageLoader,
                resolveLink: { destination in
                    WorkspaceMarkdownNavigation.url(
                        baseFilePath: metadata.path,
                        destination: destination
                    )
                },
                imageBuilder: { context in
                    AnyView(WorkspaceMarkdownImageView(
                        model: model,
                        baseFilePath: metadata.path,
                        agentId: agentId,
                        context: context,
                        home: home
                    ))
                },
                onOpenURL: { url in
                    handle(url)
                }
            )
        )
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    private func handle(_ url: URL) -> Bool {
        switch WorkspaceMarkdownNavigation.action(for: url) {
        case .openFile(let path):
            home.openWorkspaceFile(
                agentId: agentId,
                agentName: agentName,
                path: path
            )
            return true
        case .scrollToAnchor(let id):
            return WorkspaceMarkdownAnchorNavigation.scrollToAnchor(
                anchorID: id,
                in: content,
                using: onScrollToAnchor
            )
        case .openExternal(let externalURL):
            UIApplication.shared.open(
                externalURL,
                options: [:],
                completionHandler: nil
            )
            return true
        case .ignore:
            return false
        }
    }
}

private struct WorkspaceMarkdownImageView: View {
    let model: WorkspaceFileModel
    let baseFilePath: String
    let agentId: String
    let context: MarkdownImageContext
    let home: HomeModel

    var body: some View {
        switch MarkdownImagePolicy.classify(context.source) {
        case .remote(let url):
            MarkdownRemoteImageView(
                url: url,
                context: context,
                loader: home.connection.remoteImageLoader
            )
        case .relative(let source):
            if let target = WorkspaceMarkdownResolver.resolveImage(
                baseFilePath: baseFilePath,
                source: source,
                agentId: agentId
            ) {
                targetContent(target)
            } else {
                fallback
            }
        case .unsupported:
            fallback
        }
    }

    private var fallback: some View {
        MarkdownImageFallbackView(
            text: MarkdownImagePolicy.fallbackText(for: context)
        )
    }

    private func targetContent(_ target: WorkspaceMarkdownImage) -> some View {
        MarkdownImageStateView(
            state: model.markdownImageState(for: target).displayState,
            isSVG: WorkspacePresentation.isSVGPath(target.path),
            context: context
        ) {
            retry(target)
        }
    }

    private func retry(_ target: WorkspaceMarkdownImage) {
        home.launch { await model.retryMarkdownImage(path: target.path) }
    }
}

private extension WorkspaceImageState {
    var displayState: MarkdownImageDisplayState {
        switch self {
        case .idle, .loading:
            return .loading
        case .loaded(let data):
            return .loaded(data)
        case .failed(let failure):
            return .failed(failure)
        }
    }
}
