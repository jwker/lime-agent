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
        ProgressView("正在加载文件…")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载文件", systemImage: "exclamationmark.triangle")
        } description: {
            Text(failureDescription(failure))
        } actions: {
            Button("重试") {
                home.launch { await model.load() }
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .accessibilityLabel("重试加载文件")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func loadedView(_ metadata: WorkspaceFileMetadata) -> some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    previewSection("文件信息") {
                        LimeMetadataField(label: "名称", value: metadata.name)
                        LimeMetadataField(label: "路径", value: metadata.path, monospaced: true)
                        LimeMetadataField(
                            label: "类型",
                            value: WorkspacePresentation.typeLabel(for: metadata.previewType)
                        )
                        LimeMetadataField(
                            label: "大小",
                            value: WorkspacePresentation.formatFileSize(metadata.size),
                            monospaced: true
                        )
                    }

                    previewSection("预览") {
                        previewBody(metadata, proxy: proxy)
                    }
                }
                .padding(.horizontal, 16)
                .padding(.top, 12)
                .padding(.bottom, 160)
            }
        }
    }

    private func previewSection<Content: View>(
        _ title: String,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(title)
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(LimeTheme.ink2)
                .padding(.horizontal, 4)

            VStack(alignment: .leading, spacing: 12) {
                content()
            }
            .padding(16)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: LimeRadius.card, style: .continuous)
                    .fill(LimeTheme.fieldBackground)
            )
            .overlay(
                RoundedRectangle(cornerRadius: LimeRadius.card, style: .continuous)
                    .stroke(LimeTheme.line, lineWidth: 1)
            )
        }
    }

    @ViewBuilder
    private func previewBody(
        _ metadata: WorkspaceFileMetadata,
        proxy: ScrollViewProxy
    ) -> some View {
        if metadata.isUnsupported {
            ContentUnavailableView {
                Label("暂不支持预览", systemImage: "eye.slash")
            }
            .frame(maxWidth: .infinity)
        } else if metadata.isTooLarge {
            ContentUnavailableView {
                Label("文件过大", systemImage: "exclamationmark.triangle")
            }
            .frame(maxWidth: .infinity)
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
                home: home,
                onScrollToAnchor: { anchorID in
                    Task { @MainActor in
                        await Task.yield()
                        proxy.scrollTo(anchorID, anchor: .top)
                    }
                }
            )
        }
    }

    @ViewBuilder
    private func imagePreview(_ metadata: WorkspaceFileMetadata) -> some View {
        switch model.imageState {
        case .idle, .loading:
            ProgressView("正在加载图片…")
                .frame(maxWidth: .infinity)
                .padding(.vertical, 24)
                .accessibilityLabel("正在加载图片")
        case .failed(let failure):
            ContentUnavailableView {
                Label("无法加载图片", systemImage: "photo.badge.exclamationmark")
            } description: {
                Text(failureDescription(failure))
            } actions: {
                Button("重试") {
                    home.launch { await model.retryImage() }
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .accessibilityLabel("重试加载图片")
            }
            .frame(maxWidth: .infinity)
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
                    RoundedRectangle(cornerRadius: LimeRadius.field, style: .continuous)
                        .fill(LimeTheme.fieldBackground)
                )
                .clipShape(RoundedRectangle(cornerRadius: LimeRadius.field, style: .continuous))
                .accessibilityLabel(metadata.name)
        case .raster(let image):
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: 340)
                .accessibilityLabel(metadata.name)
        case nil:
            ContentUnavailableView {
                Label("无法显示图片", systemImage: "photo.badge.exclamationmark")
            } description: {
                Text("图片数据无法解码，请重试。")
            } actions: {
                Button("重试") {
                    home.launch { await model.retryImage() }
                }
                .buttonStyle(.glassProminent)
                .tint(LimeTheme.accent)
                .accessibilityLabel("重试加载图片")
            }
            .frame(maxWidth: .infinity)
        }
    }

    private func failureDescription(_ failure: LoadFailure) -> String {
        [failure.message, failure.hint]
            .compactMap { $0 }
            .filter { !$0.isEmpty }
            .joined(separator: "\n")
    }
}
