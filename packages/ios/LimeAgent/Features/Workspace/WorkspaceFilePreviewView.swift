import SwiftUI

struct WorkspaceFilePreviewView: View {
    private enum PresentedSheet: String, Identifiable {
        case info
        case outline

        var id: String { rawValue }
    }

    let agentId: String
    let agentName: String
    let path: String
    let home: HomeModel

    @State private var model: WorkspaceFileModel
    @State private var presentedSheet: PresentedSheet?
    @State private var activeOutlineID: String?
    @State private var outlineHeadingMinY: [String: Double] = [:]
    @State private var outlineScrollProgress: Double = 0
    @State private var pendingOutlineScrollID: String?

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
                ToolbarItemGroup(placement: .topBarTrailing) {
                    if !model.markdownOutline.isEmpty {
                        Button {
                            presentedSheet = .outline
                        } label: {
                            Image(systemName: "list.bullet.indent")
                        }
                        .accessibilityLabel("文档大纲")
                        .accessibilityHint("查看并跳转到文档标题")
                        .accessibilityIdentifier("workspace-outline-button")
                    }
                    Button {
                        presentedSheet = .info
                    } label: {
                        Image(systemName: "info.circle")
                    }
                    .accessibilityLabel("文件信息")
                    .accessibilityHint("查看当前文件的名称、路径、类型和大小")
                    .accessibilityIdentifier("workspace-info-button")
                }
            }
        }
        .sheet(item: $presentedSheet) { sheet in
            switch sheet {
            case .info:
                if let metadata = loadedMetadata {
                    WorkspaceFileInfoSheet(metadata: metadata)
                }
            case .outline:
                WorkspaceOutlineSheet(
                    entries: model.markdownOutline,
                    activeID: activeOutlineID
                ) { entry in
                    activeOutlineID = entry.id
                    pendingOutlineScrollID = entry.id
                    presentedSheet = nil
                }
            }
        }
        .onChange(of: model.markdownOutline) { _, entries in
            if let current = activeOutlineID,
               !entries.contains(where: { $0.id == current }) {
                activeOutlineID = nil
            }
            updateActiveOutlineID()
        }
        .task(id: path) {
            activeOutlineID = nil
            outlineHeadingMinY = [:]
            outlineScrollProgress = 0
            pendingOutlineScrollID = nil
            await model.load()
        }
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
                            .padding(.horizontal, 24)
                            .padding(.top, 12)
                            .padding(.bottom, 160)
                            .coordinateSpace(
                                .named(WorkspaceMarkdownPreview.scrollCoordinateSpace)
                            )
                    }
                    .onPreferenceChange(
                        MarkdownHeadingFramesPreferenceKey.self
                    ) { frames in
                        outlineHeadingMinY = frames
                        updateActiveOutlineID()
                    }
                    .onScrollGeometryChange(for: Double.self) { geometry in
                        Double(
                            geometry.contentOffset.y
                                + geometry.contentInsets.top
                        )
                    } action: { _, progress in
                        outlineScrollProgress = progress
                        updateActiveOutlineID()
                    }
                    .onChange(of: pendingOutlineScrollID) { _, anchorID in
                        guard let anchorID else { return }
                        pendingOutlineScrollID = nil
                        scrollToAnchor(anchorID, proxy: proxy)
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
                    scrollToAnchor(anchorID, proxy: proxy)
                }
            )
        }
    }

    private func scrollToAnchor(_ anchorID: String, proxy: ScrollViewProxy) {
        Task { @MainActor in
            await Task.yield()
            proxy.scrollTo(anchorID, anchor: .top)
        }
    }

    private func updateActiveOutlineID() {
        let next = MarkdownOutlineActivation.activeID(
            entries: model.markdownOutline,
            headingMinY: outlineHeadingMinY,
            scrollProgress: outlineScrollProgress
        )
        if activeOutlineID != next {
            activeOutlineID = next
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

private struct WorkspaceOutlineSheet: View {
    let entries: [MarkdownOutlineEntry]
    let activeID: String?
    let onSelect: (MarkdownOutlineEntry) -> Void

    @Environment(\.dismiss) private var dismiss

    private var minimumLevel: Int {
        entries.map(\.level).min() ?? 1
    }

    var body: some View {
        NavigationStack {
            ZStack {
                LimeTheme.readingCard
                    .ignoresSafeArea()
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 2) {
                            ForEach(entries) { entry in
                                Button {
                                    onSelect(entry)
                                } label: {
                                    Text(entry.text)
                                        .limeFont(
                                            15,
                                            weight: entry.id == activeID
                                                ? .semibold
                                                : .regular
                                        )
                                        .foregroundStyle(
                                            entry.id == activeID
                                                ? LimeTheme.ink
                                                : LimeTheme.ink2
                                        )
                                        .frame(
                                            maxWidth: .infinity,
                                            alignment: .leading
                                        )
                                        .padding(.vertical, 9)
                                        .padding(
                                            .leading,
                                            CGFloat(
                                                max(0, entry.level - minimumLevel)
                                            ) * 14
                                        )
                                        .contentShape(Rectangle())
                                }
                                .buttonStyle(.plain)
                                .id(entry.id)
                                .accessibilityLabel(entry.text)
                                .accessibilityAddTraits(
                                    entry.id == activeID ? .isSelected : []
                                )
                            }
                        }
                        .padding(.horizontal, 16)
                        .padding(.vertical, 12)
                    }
                    .onAppear {
                        guard
                            let activeID,
                            entries.contains(where: { $0.id == activeID })
                        else { return }
                        proxy.scrollTo(activeID, anchor: .center)
                    }
                }
            }
            .navigationTitle("文档大纲")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button("完成") {
                        dismiss()
                    }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}
