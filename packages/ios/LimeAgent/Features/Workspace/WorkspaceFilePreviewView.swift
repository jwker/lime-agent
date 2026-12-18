import SwiftUI

struct WorkspaceFilePreviewView: View {
    let agentId: String
    let agentName: String
    let path: String
    let home: HomeModel

    @State private var model: WorkspaceFileModel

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
        .navigationTitle(agentName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .task(id: path) { await model.load() }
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
                .font(.system(size: 13))
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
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
            VStack(alignment: .leading, spacing: 14) {
                metadataCard(metadata)
                previewBody(metadata)
            }
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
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
                .font(.system(size: 25, weight: .medium))
                .foregroundStyle(LimeTheme.ink2)
            Text(title)
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(LimeTheme.ink)
        }
        .padding(.horizontal, 16)
        .padding(.vertical, 28)
        .frame(maxWidth: .infinity)
        .limeGlassCard(cornerRadius: 22)
    }

    @ViewBuilder
    private func imagePreview(_ metadata: WorkspaceFileMetadata) -> some View {
        switch model.imageState {
        case .idle, .loading:
            VStack(spacing: 10) {
                ProgressView()
                Text("正在加载图片…")
                    .font(.system(size: 13))
                    .foregroundStyle(LimeTheme.ink2)
            }
            .padding(.vertical, 40)
            .frame(maxWidth: .infinity)
            .limeGlassCard(cornerRadius: 22)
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
                .font(.system(size: 14, weight: .semibold))
                .frame(maxWidth: .infinity)
                .frame(height: 38)
        }
        .buttonStyle(.glassProminent)
        .tint(LimeTheme.accent)
    }

    private var imageDecodeFailure: some View {
        VStack(spacing: 10) {
            Image(systemName: "photo.badge.exclamationmark")
                .font(.system(size: 25, weight: .medium))
                .foregroundStyle(LimeTheme.ink2)
            Text("无法显示图片")
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(LimeTheme.ink)
            Text("图片数据无法解码，请重试。")
                .font(.system(size: 12.5))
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
                .font(.system(size: 11.5, weight: .semibold))
                .foregroundStyle(LimeTheme.ink3)
            Text(value)
                .font(
                    monospaced
                        ? .system(size: 12.5, design: .monospaced)
                        : .system(size: 13.5)
                )
                .foregroundStyle(LimeTheme.ink)
                .lineSpacing(2)
                .fixedSize(horizontal: false, vertical: true)
                .textSelection(.enabled)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}
