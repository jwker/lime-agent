import SwiftUI
import UIKit

struct WorkspaceMarkdownPreview: View {
    static let markdownSurface: MarkdownSurface = .workspaceDocument

    let agentId: String
    let agentName: String
    let metadata: WorkspaceFileMetadata
    let content: String
    let model: WorkspaceFileModel
    let home: HomeModel

    var body: some View {
        MarkdownView(
            text: content,
            surface: Self.markdownSurface,
            options: MarkdownRenderOptions(
                parseImages: true,
                resolveLink: { destination in
                    WorkspaceMarkdownNavigation.url(
                        baseFilePath: metadata.path,
                        destination: destination
                    )
                },
                imageBuilder: { source in
                    AnyView(WorkspaceMarkdownImageView(
                        model: model,
                        baseFilePath: metadata.path,
                        agentId: agentId,
                        source: source,
                        home: home
                    ))
                },
                onOpenURL: { url in
                    switch WorkspaceMarkdownNavigation.action(for: url) {
                    case .openFile(let path):
                        home.openWorkspaceFile(
                            agentId: agentId,
                            agentName: agentName,
                            path: path
                        )
                        return true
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
            )
        )
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

private struct WorkspaceMarkdownImageView: View {
    let model: WorkspaceFileModel
    let baseFilePath: String
    let agentId: String
    let source: String
    let home: HomeModel

    var body: some View {
        if let target = WorkspaceMarkdownResolver.resolveImage(
            baseFilePath: baseFilePath,
            source: source,
            agentId: agentId
        ) {
            targetContent(target)
        } else {
            placeholder(
                icon: "photo",
                title: "无法显示此图片",
                detail: "仅支持加载 workspace 内的相对图片。"
            )
        }
    }

    @ViewBuilder
    private func targetContent(_ target: WorkspaceMarkdownImage) -> some View {
        switch model.markdownImageState(for: target) {
        case .loading, .idle:
            loadingPlaceholder
        case .loaded(let data):
            loadedImage(target, data: data)
        case .failed(let failure):
            failurePlaceholder(target, failure: failure)
        }
    }

    private var loadingPlaceholder: some View {
        ProgressView("正在加载图片…")
            .frame(maxWidth: .infinity, minHeight: 84)
            .background(placeholderBackground)
            .accessibilityLabel("正在加载图片")
    }

    @ViewBuilder
    private func loadedImage(_ target: WorkspaceMarkdownImage, data: Data) -> some View {
        switch WorkspaceImagePayload.decode(
            data: data,
            isSVG: WorkspacePresentation.isSVGPath(target.path)
        ) {
        case .svg(let svgData):
            SVGPreviewView(data: svgData)
                .frame(maxWidth: .infinity)
                .frame(height: 220)
                .background(placeholderBackground)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        case .raster(let image):
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: 320)
                .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
        case nil:
            decodeFailure(target)
        }
    }

    private func failurePlaceholder(
        _ target: WorkspaceMarkdownImage,
        failure: LoadFailure
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Label {
                Text(failure.message)
                    .font(.subheadline)
                    .fixedSize(horizontal: false, vertical: true)
            } icon: {
                Image(systemName: "exclamationmark.triangle.fill")
                    .foregroundStyle(LimeTheme.danger)
            }
            if let hint = failure.hint, !hint.isEmpty {
                Text(hint)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            retryButton(target)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func decodeFailure(_ target: WorkspaceMarkdownImage) -> some View {
        VStack(spacing: 8) {
            placeholder(
                icon: "photo.badge.exclamationmark",
                title: "无法显示图片",
                detail: "图片数据无法解码，请重试。"
            )
            retryButton(target)
        }
    }

    private func retryButton(_ target: WorkspaceMarkdownImage) -> some View {
        Button {
            home.launch { await model.retryMarkdownImage(path: target.path) }
        } label: {
            Text("重试")
                .limeFont(12.5, weight: .semibold)
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
        }
        .buttonStyle(.glass)
        .controlSize(.small)
        .tint(LimeTheme.ink)
        .accessibilityLabel("重试加载图片")
    }

    private func placeholder(
        icon: String,
        title: String,
        detail: String
    ) -> some View {
        VStack(spacing: 6) {
            Image(systemName: icon)
                .limeFont(20, weight: .medium)
                .foregroundStyle(LimeTheme.ink2)
                .accessibilityHidden(true)
            Text(title)
                .limeFont(13, weight: .semibold)
                .foregroundStyle(LimeTheme.ink)
            Text(detail)
                .limeFont(11.5)
                .foregroundStyle(LimeTheme.ink2)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 14)
        .frame(maxWidth: .infinity)
        .background(placeholderBackground)
    }

    private var placeholderBackground: some View {
        RoundedRectangle(cornerRadius: 14, style: .continuous)
            .fill(LimeTheme.fieldBackground)
            .overlay(
                RoundedRectangle(cornerRadius: 14, style: .continuous)
                    .stroke(LimeTheme.line, lineWidth: 1)
            )
    }
}
