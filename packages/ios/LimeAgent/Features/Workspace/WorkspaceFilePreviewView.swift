import SwiftUI

struct WorkspaceFilePreviewView: View {
    let agentId: String
    let agentName: String
    let path: String
    let home: HomeModel

    @State private var model: WorkspaceFileModel
    @Environment(\.horizontalSizeClass) private var horizontalSizeClass

    init(agentId: String, agentName: String, path: String, home: HomeModel) {
        self.agentId = agentId
        self.agentName = agentName
        self.path = path
        self.home = home
        _model = State(initialValue: WorkspaceFileModel(
            connection: home.connection,
            agentId: agentId,
            path: path
        ))
    }

    var body: some View {
        ZStack {
            LimeAmbientBackground()
            content
        }
        .navigationTitle(displayTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .task(id: path) { await model.load() }
    }

    private var displayTitle: String {
        let component = (path as NSString).lastPathComponent
        return component.isEmpty ? "文件预览页" : component
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            loadingView
        case .failed(let failure):
            failedView(failure)
        case .loaded(let metadata):
            loadedView(metadata)
        }
    }

    private var loadingView: some View {
        VStack(spacing: 10) {
            ProgressView()
            Text("正在加载文件…")
                .limeFont(13)
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("正在加载文件")
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ScrollView {
            LoadFailureCard(failure: failure, onRetry: {
                home.launch { await model.load() }
            })
        }
    }

    private func loadedView(_ metadata: WorkspaceFileMetadata) -> some View {
        ScrollView {
            Group {
                if horizontalSizeClass == .regular {
                    HStack(alignment: .top, spacing: 16) {
                        metadataCard(metadata)
                            .frame(width: 280)
                        previewBody(metadata)
                            .frame(maxWidth: .infinity, alignment: .topLeading)
                    }
                } else {
                    VStack(alignment: .leading, spacing: 12) {
                        inlineFileMeta(metadata)
                        previewBody(metadata)
                    }
                }
            }
            .limeReadableWidth(LimeLayout.previewMaxWidth)
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
    }

    private func inlineFileMeta(_ metadata: WorkspaceFileMetadata) -> some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: 8) {
                filePathText(metadata)
                fileMetaChips(metadata)
            }
            VStack(alignment: .leading, spacing: 6) {
                filePathText(metadata)
                fileMetaChips(metadata)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 4)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(
            "\(metadata.name)，\(metadata.path)，\(WorkspacePresentation.typeLabel(for: metadata.previewType))，\(WorkspacePresentation.formatFileSize(metadata.size))"
        )
    }

    private func filePathText(_ metadata: WorkspaceFileMetadata) -> some View {
        Text(metadata.path)
            .limeFont(11.5, design: .monospaced)
            .foregroundStyle(LimeTheme.ink2)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func fileMetaChips(_ metadata: WorkspaceFileMetadata) -> some View {
        HStack(spacing: 6) {
            metaChip(WorkspacePresentation.typeLabel(for: metadata.previewType))
            metaChip(WorkspacePresentation.formatFileSize(metadata.size))
        }
    }

    private func metaChip(_ text: String) -> some View {
        Text(text)
            .limeFont(11, weight: .semibold)
            .foregroundStyle(LimeTheme.ink2)
            .padding(.horizontal, 9)
            .padding(.vertical, 5)
            .frame(minHeight: 24)
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(LimeTheme.chipBackground)
            )
    }

    private func metadataCard(_ metadata: WorkspaceFileMetadata) -> some View {
        AgentSectionCard("文件信息") {
            VStack(alignment: .leading, spacing: 10) {
                WorkspaceMetadataField(label: "名称", value: metadata.name)
                WorkspaceMetadataField(label: "路径", value: metadata.path, monospaced: true)
                WorkspaceMetadataField(
                    label: "类型",
                    value: WorkspacePresentation.typeLabel(for: metadata.previewType)
                )
                WorkspaceMetadataField(
                    label: "大小",
                    value: WorkspacePresentation.formatFileSize(metadata.size),
                    monospaced: true
                )
            }
        }
    }

    @ViewBuilder
    private func previewBody(_ metadata: WorkspaceFileMetadata) -> some View {
        if metadata.isUnsupported {
            statusCard(icon: "eye.slash", title: "暂不支持预览")
        } else if metadata.isTooLarge {
            statusCard(icon: "exclamationmark.triangle", title: "文件过大")
        } else if metadata.isReadyImage {
            imagePreview(metadata)
        } else if metadata.isReadyHTML {
            WorkspaceHTMLPreviewView(metadata: metadata, model: model, home: home)
        } else if metadata.isReadyMarkdown, let content = metadata.content {
            WorkspaceMarkdownPreview(
                agentId: agentId,
                agentName: agentName,
                metadata: metadata,
                content: content,
                model: model,
                home: home
            )
        }
    }

    private func statusCard(icon: String, title: String) -> some View {
        VStack(spacing: 8) {
            Image(systemName: icon)
                .limeFont(25, weight: .medium)
                .foregroundStyle(LimeTheme.ink2)
                .accessibilityHidden(true)
            Text(title)
                .limeFont(16, weight: .semibold)
                .foregroundStyle(LimeTheme.ink)
                .multilineTextAlignment(.center)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 28)
        .frame(maxWidth: .infinity)
        .limeGlassCard(cornerRadius: 22)
        .accessibilityElement(children: .combine)
    }

    @ViewBuilder
    private func imagePreview(_ metadata: WorkspaceFileMetadata) -> some View {
        switch model.imageState {
        case .idle, .loading:
            VStack(spacing: 10) {
                ProgressView()
                Text("正在加载图片…")
                    .limeFont(13)
                    .foregroundStyle(LimeTheme.ink2)
            }
            .padding(.vertical, 40)
            .frame(maxWidth: .infinity)
            .limeGlassCard(cornerRadius: 22)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("正在加载图片")
        case .failed(let failure):
            VStack(alignment: .leading, spacing: 12) {
                AgentActionErrorView(failure: failure)
                imageRetryButton
            }
            .padding(14)
            .frame(maxWidth: .infinity, alignment: .leading)
            .limeGlassCard(cornerRadius: 22)
        case .loaded(let data):
            imageContainer(metadata, data: data)
        }
    }

    @ViewBuilder
    private func imageContainer(_ metadata: WorkspaceFileMetadata, data: Data) -> some View {
        switch WorkspaceImagePayload.decode(data: data, isSVG: model.isSVGImage) {
        case .svg(let svgData):
            SVGPreviewView(data: svgData)
                .frame(maxWidth: .infinity)
                .frame(height: 340)
                .background(
                    RoundedRectangle(cornerRadius: 16, style: .continuous)
                        .fill(LimeTheme.fieldBackground)
                )
                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                .accessibilityLabel(metadata.name)
                .padding(10)
                .limeGlassCard(cornerRadius: 22)
        case .raster(let image):
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: 340)
                .padding(10)
                .limeGlassCard(cornerRadius: 22)
                .accessibilityLabel(metadata.name)
        case nil:
            imageDecodeFailure
        }
    }

    private var imageRetryButton: some View {
        Button {
            home.launch { await model.retryImage() }
        } label: {
            Text("重试")
                .limeFont(14, weight: .semibold)
                .foregroundStyle(LimeTheme.accentForeground)
                .multilineTextAlignment(.center)
                .padding(.vertical, 6)
                .frame(maxWidth: .infinity)
                .frame(minHeight: 38)
        }
        .buttonStyle(.glassProminent)
        .tint(LimeTheme.accent)
        .accessibilityLabel("重试加载图片")
    }

    private var imageDecodeFailure: some View {
        VStack(spacing: 10) {
            Image(systemName: "photo.badge.exclamationmark")
                .limeFont(25, weight: .medium)
                .foregroundStyle(LimeTheme.ink2)
                .accessibilityHidden(true)
            Text("无法显示图片")
                .limeFont(16, weight: .semibold)
                .foregroundStyle(LimeTheme.ink)
            Text("图片数据无法解码，请重试。")
                .limeFont(12.5)
                .foregroundStyle(LimeTheme.ink2)
            imageRetryButton
                .padding(.top, 4)
        }
        .padding(16)
        .frame(maxWidth: .infinity)
        .limeGlassCard(cornerRadius: 22)
    }
}

private struct WorkspaceMetadataField: View {
    let label: String
    let value: String
    var monospaced = false

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(label)
                .limeFont(11.5, weight: .semibold)
                .foregroundStyle(LimeTheme.ink3)
            Text(value)
                .limeFont(monospaced ? 12.5 : 13.5, design: monospaced ? .monospaced : .default)
                .foregroundStyle(LimeTheme.ink)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
