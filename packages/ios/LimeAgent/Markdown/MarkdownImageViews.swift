import SwiftUI
import UIKit

enum MarkdownImageLayout {
    static let maxHeight: CGFloat = 320
    static let cornerRadius: CGFloat = 14
    static let placeholderMinWidth: CGFloat = 160
    static let placeholderMinHeight: CGFloat = 120
    static let svgHeight: CGFloat = 220
    static let svgMaxWidth: CGFloat = 320
}

enum MarkdownImageAccessibility {
    static let closeLabel = "关闭图片预览"
    static let resetZoomLabel = "查看原图"
    static let retryLabel = "重试加载图片"

    static func imageLabel(alt: String) -> String {
        let trimmed = alt.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "图片" : "图片：\(trimmed)"
    }

    static func fullscreenLabel(alt: String) -> String {
        let trimmed = alt.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "图片预览" : "图片预览：\(trimmed)"
    }

    static func loadingLabel(alt: String) -> String {
        let trimmed = alt.trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? "正在加载图片" : "正在加载图片：\(trimmed)"
    }
}

enum MarkdownImageDisplayState: Equatable {
    case loading
    case loaded(Data)
    case failed(LoadFailure)

    init(_ state: RemoteImageLoadState) {
        switch state {
        case .idle, .loading:
            self = .loading
        case .loaded(let data):
            self = .loaded(data)
        case .failed(let failure):
            self = .failed(failure)
        }
    }
}

struct MarkdownImageFallbackView: View {
    let text: String

    var body: some View {
        Text(text)
            .font(.system(size: 15))
            .foregroundStyle(LimeTheme.ink2)
            .fixedSize(horizontal: false, vertical: true)
    }
}

struct MarkdownImageLoadingView: View {
    let alt: String

    var body: some View {
        ProgressView()
            .controlSize(.regular)
            .frame(
                minWidth: MarkdownImageLayout.placeholderMinWidth,
                maxWidth: .infinity,
                minHeight: MarkdownImageLayout.placeholderMinHeight
            )
            .background(MarkdownImagePlaceholderBackground())
            .accessibilityLabel(MarkdownImageAccessibility.loadingLabel(alt: alt))
    }
}

struct MarkdownImageFailureView: View {
    let message: String
    let detail: String?
    let onRetry: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            Label {
                Text(message)
                    .font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
            } icon: {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(LimeTheme.danger)
            }
            if let detail, !detail.isEmpty {
                Text(detail)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            Button(action: onRetry) {
                Text("重试")
                    .limeFont(12.5, weight: .semibold)
                    .padding(.horizontal, 12)
                    .padding(.vertical, 6)
            }
            .buttonStyle(.glass)
            .controlSize(.small)
            .tint(LimeTheme.ink)
            .accessibilityLabel(MarkdownImageAccessibility.retryLabel)
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(MarkdownImagePlaceholderBackground())
        .accessibilityElement(children: .contain)
    }
}

struct MarkdownImageLoadedView: View {
    let payload: WorkspaceImagePayload
    let context: MarkdownImageContext

    @Environment(\.openURL) private var openURL
    @State private var viewer = MarkdownImageViewerModel()

    var body: some View {
        Button {
            switch context.tapAction {
            case .openLink(let linkURL):
                openURL(linkURL)
            case .presentViewer:
                viewer.open(payload: payload, context: context)
            }
        } label: {
            imageContent
        }
        .buttonStyle(.plain)
        .accessibilityLabel(MarkdownImageAccessibility.imageLabel(alt: context.alt))
        .accessibilityHint(context.linkURL == nil ? "轻点查看大图" : "轻点打开链接")
        .fullScreenCover(
            item: Binding(
                get: { viewer.presentedImage },
                set: { viewer.presentedImage = $0 }
            )
        ) { item in
            MarkdownImageFullscreenView(item: item)
        }
    }

    @ViewBuilder
    private var imageContent: some View {
        switch payload {
        case .raster(let image):
            Image(uiImage: image)
                .resizable()
                .interpolation(.high)
                .scaledToFit()
                .frame(
                    maxWidth: max(image.size.width, 1),
                    maxHeight: MarkdownImageLayout.maxHeight
                )
                .clipShape(
                    RoundedRectangle(
                        cornerRadius: MarkdownImageLayout.cornerRadius,
                        style: .continuous
                    )
                )
        case .svg(let data):
            SVGPreviewView(data: data)
                .frame(maxWidth: MarkdownImageLayout.svgMaxWidth)
                .frame(height: MarkdownImageLayout.svgHeight)
                .background(
                    RoundedRectangle(
                        cornerRadius: MarkdownImageLayout.cornerRadius,
                        style: .continuous
                    )
                    .fill(LimeTheme.fieldBackground)
                )
                .clipShape(
                    RoundedRectangle(
                        cornerRadius: MarkdownImageLayout.cornerRadius,
                        style: .continuous
                    )
                )
        }
    }
}

struct MarkdownImageStateView: View {
    let state: MarkdownImageDisplayState
    let isSVG: Bool
    let context: MarkdownImageContext
    let onRetry: () -> Void

    var body: some View {
        switch state {
        case .loading:
            MarkdownImageLoadingView(alt: context.alt)
        case .loaded(let data):
            if let payload = WorkspaceImagePayload.decode(data: data, isSVG: isSVG) {
                MarkdownImageLoadedView(payload: payload, context: context)
            } else {
                MarkdownImageFailureView(
                    message: "无法显示图片",
                    detail: "图片数据无法解码，请重试。",
                    onRetry: onRetry
                )
            }
        case .failed(let failure):
            MarkdownImageFailureView(
                message: failure.message,
                detail: failure.hint,
                onRetry: onRetry
            )
        }
    }
}

struct MarkdownDefaultImageView: View {
    let context: MarkdownImageContext
    let remoteImageLoader: RemoteImageLoader?

    var body: some View {
        switch MarkdownImagePolicy.classify(context.source) {
        case .remote(let url):
            if let remoteImageLoader {
                MarkdownRemoteImageView(
                    url: url,
                    context: context,
                    loader: remoteImageLoader
                )
            } else {
                fallback
            }
        case .relative, .unsupported:
            fallback
        }
    }

    private var fallback: some View {
        MarkdownImageFallbackView(
            text: MarkdownImagePolicy.fallbackText(for: context)
        )
    }
}

struct MarkdownRemoteImageView: View {
    let url: URL
    let context: MarkdownImageContext
    let loader: RemoteImageLoader

    var body: some View {
        MarkdownImageStateView(
            state: MarkdownImageDisplayState(loader.state(for: url)),
            isSVG: WorkspacePresentation.isSVGPath(url.path),
            context: context
        ) {
            Task { await loader.retry(url) }
        }
        .task(id: url) {
            await loader.loadIfNeeded(url)
        }
    }
}

private struct MarkdownImagePlaceholderBackground: View {
    var body: some View {
        RoundedRectangle(cornerRadius: MarkdownImageLayout.cornerRadius, style: .continuous)
            .fill(LimeTheme.fieldBackground)
            .overlay(
                RoundedRectangle(cornerRadius: MarkdownImageLayout.cornerRadius, style: .continuous)
                    .stroke(LimeTheme.line, lineWidth: 1)
            )
    }
}
