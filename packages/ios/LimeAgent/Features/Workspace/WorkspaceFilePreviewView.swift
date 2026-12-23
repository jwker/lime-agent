import SwiftUI

struct WorkspaceFilePreviewView: View {
    let agentId: String
    let agentName: String
    let path: String
    let home: HomeModel

    @State private var model: WorkspaceFileModel
    @State private var isInfoPresented = false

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
            LimeTheme.readingCard
                .ignoresSafeArea()
            content
        }
        .navigationTitle(displayTitle)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
            if loadedMetadata != nil {
                ToolbarItem(placement: .topBarTrailing) {
                    Button {
                        isInfoPresented = true
                    } label: {
                        Image(systemName: "info.circle")
                    }
                    .accessibilityLabel("文件信息")
                    .accessibilityHint("查看当前文件的名称、路径、类型和大小")
                }
            }
        }
        .sheet(isPresented: $isInfoPresented) {
            if let metadata = loadedMetadata {
                WorkspaceFileInfoSheet(metadata: metadata)
            }
        }
        .task(id: path) { await model.load() }
    }

    private var loadedMetadata: WorkspaceFileMetadata? {
        if case .loaded(let metadata) = model.state {
            return metadata
        }
        return nil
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
        Group {
            if metadata.isReadyHTML {
                WorkspaceHTMLPreviewView(metadata: metadata, model: model, home: home)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else if metadata.isReadyImage {
                imagePreview(metadata)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                ScrollViewReader { proxy in
                    ScrollView {
                        previewBody(metadata, proxy: proxy)
                            .padding(.horizontal, 16)
                            .padding(.top, 12)
                            .padding(.bottom, 160)
                    }
                }
            }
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
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .accessibilityLabel(metadata.name)
        case .raster(let image):
            Image(uiImage: image)
                .resizable()
                .scaledToFit()
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .padding(16)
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

private struct WorkspaceFileInfoSheet: View {
    let metadata: WorkspaceFileMetadata
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ZStack {
                LimeTheme.readingCard
                    .ignoresSafeArea()
                ScrollView {
                    VStack(alignment: .leading, spacing: 14) {
                        LimeMetadataField(label: "名称", value: metadata.name)
                        LimeMetadataField(
                            label: "路径",
                            value: metadata.path,
                            monospaced: true
                        )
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
                    .padding(16)
                }
            }
            .navigationTitle("文件信息")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") {
                        dismiss()
                    }
                }
            }
        }
        .presentationDetents([.medium])
        .presentationDragIndicator(.visible)
    }
}
