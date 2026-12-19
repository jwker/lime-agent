import SwiftUI

struct WorkspaceFilesView: View {
    let agentId: String
    let agentName: String
    let home: HomeModel

    @State private var model: WorkspaceTreeModel
    @Environment(\.dismiss) private var dismiss

    init(agentId: String, agentName: String, home: HomeModel) {
        self.agentId = agentId
        self.agentName = agentName
        self.home = home
        _model = State(initialValue: WorkspaceTreeModel(
            connection: home.connection,
            agentId: agentId
        ))
    }

    var body: some View {
        ZStack {
            LimeAmbientBackground()
            content
        }
        .navigationTitle("文件")
        .navigationBarTitleDisplayMode(.inline)
        .navigationBarBackButtonHidden(true)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Button {
                    dismiss()
                } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "chevron.left")
                        Text(agentName)
                            .lineLimit(1)
                    }
                }
                .accessibilityLabel("返回 \(agentName)")
            }
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    home.launch { await model.refresh() }
                } label: {
                    if model.isRefreshing {
                        ProgressView()
                            .controlSize(.small)
                            .accessibilityHidden(true)
                    } else {
                        Image(systemName: "arrow.clockwise")
                    }
                }
                .accessibilityLabel(model.isRefreshing ? "正在刷新" : "刷新")
                .disabled(model.isRefreshing)
            }
        }
        .background(InteractivePopGestureEnabler())
        .task { await model.loadIfNeeded() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.rootState {
        case .loading:
            loadingView
        case .failed(let failure):
            failedView(failure)
        case .loaded:
            if model.workspaceEmpty {
                emptyView
            } else {
                treeView
            }
        }
    }

    private var loadingView: some View {
        ProgressView("正在加载目录…")
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载目录", systemImage: "exclamationmark.triangle")
        } description: {
            Text(
                [failure.message, failure.hint]
                    .compactMap { $0 }
                    .filter { !$0.isEmpty }
                    .joined(separator: "\n")
            )
        } actions: {
            Button("重试") {
                home.launch { await model.load() }
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .accessibilityLabel("重试加载目录")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var emptyView: some View {
        ContentUnavailableView {
            Label("目录为空", systemImage: "folder")
        } description: {
            Text("让 Agent 在会话中生成文件后，这里会显示 workspace 目录的内容。")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private var treeView: some View {
        List {
            Section {
                if case .loaded(let entries) = model.rootState {
                    ForEach(entries) { entry in
                        WorkspaceTreeEntryView(
                            entry: entry,
                            model: model,
                            home: home,
                            agentId: agentId,
                            agentName: agentName
                        )
                    }
                }
            } header: {
                Label("workspace", systemImage: "folder")
                    .textCase(nil)
                    .accessibilityLabel("workspace 目录")
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
    }
}

private struct WorkspaceTreeEntryView: View {
    let entry: WorkspaceEntry
    let model: WorkspaceTreeModel
    let home: HomeModel
    let agentId: String
    let agentName: String
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        if entry.isDirectory {
            DisclosureGroup(isExpanded: expandedBinding) {
                WorkspaceDirectoryContents(
                    path: entry.path,
                    model: model,
                    home: home,
                    agentId: agentId,
                    agentName: agentName
                )
            } label: {
                entryLabel
            }
        } else {
            Button {
                home.openWorkspaceFile(
                    agentId: agentId,
                    agentName: agentName,
                    path: entry.path
                )
            } label: {
                entryLabel
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(entryAccessibilityLabel)
            .accessibilityHint("打开文件预览页")
        }
    }

    private var expandedBinding: Binding<Bool> {
        Binding(
            get: { model.isExpanded(entry.path) },
            set: { isExpanded in
                guard isExpanded != model.isExpanded(entry.path) else { return }
                home.launch { await model.toggleDirectory(entry) }
            }
        )
    }

    private var entryLabel: some View {
        HStack(alignment: dynamicTypeSize.isAccessibilitySize ? .top : .center, spacing: 10) {
            Image(systemName: WorkspacePresentation.iconName(for: entry))
                .font(.body)
                .foregroundStyle(entry.isDirectory ? LimeTheme.ink2 : LimeTheme.ink)
                .frame(width: 20)

            VStack(alignment: .leading, spacing: 2) {
                Text(entry.name)
                    .font(.body)
                    .foregroundStyle(LimeTheme.ink)
                    .lineLimit(dynamicTypeSize.isAccessibilitySize ? nil : 2)
                    .truncationMode(.middle)
                    .fixedSize(horizontal: false, vertical: dynamicTypeSize.isAccessibilitySize)

                Text(entrySubtitle)
                    .font(.caption)
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .frame(maxWidth: .infinity, alignment: .leading)

            if !entry.isDirectory {
                Text(WorkspacePresentation.typeLabel(for: entry))
                    .font(.caption2.weight(.semibold))
                    .foregroundStyle(.secondary)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .padding(.vertical, 2)
        .frame(minHeight: 44, alignment: .leading)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(entryAccessibilityLabel)
        .accessibilityValue(entryAccessibilityValue)
        .accessibilityHint(entryAccessibilityHint)
    }

    private var entrySubtitle: String {
        entry.isDirectory
            ? "文件夹"
            : WorkspacePresentation.formatFileSize(entry.fileSize)
    }

    private var entryAccessibilityLabel: String {
        var parts = [entry.name]
        if entry.isDirectory {
            parts.append("文件夹")
        } else {
            parts.append(WorkspacePresentation.typeLabel(for: entry))
            parts.append(WorkspacePresentation.formatFileSize(entry.fileSize))
        }
        return parts.joined(separator: "，")
    }

    private var entryAccessibilityValue: String {
        guard entry.isDirectory else { return "" }
        return model.isExpanded(entry.path) ? "已展开" : "已折叠"
    }

    private var entryAccessibilityHint: String {
        if entry.isDirectory {
            return model.isExpanded(entry.path) ? "收起目录" : "展开目录"
        }
        return "打开文件预览页"
    }
}

private struct WorkspaceDirectoryContents: View {
    let path: String
    let model: WorkspaceTreeModel
    let home: HomeModel
    let agentId: String
    let agentName: String

    var body: some View {
        Group {
            switch model.directories[path] ?? .loading {
            case .loading:
                HStack(spacing: 8) {
                    ProgressView()
                        .controlSize(.small)
                    Text("加载中…")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                }
                .accessibilityElement(children: .combine)
                .accessibilityLabel("正在加载目录")

            case .failed(let failure):
                VStack(alignment: .leading, spacing: 8) {
                    Label {
                        Text(failure.message)
                            .fixedSize(horizontal: false, vertical: true)
                    } icon: {
                        Image(systemName: "exclamationmark.triangle.fill")
                            .foregroundStyle(LimeTheme.danger)
                    }
                    .font(.subheadline)

                    if let hint = failure.hint, !hint.isEmpty {
                        Text(hint)
                            .font(.footnote)
                            .foregroundStyle(.secondary)
                            .fixedSize(horizontal: false, vertical: true)
                    }

                    Button("重试") {
                        home.launch { await model.retryDirectory(path: path) }
                    }
                    .buttonStyle(.glass)
                    .controlSize(.small)
                    .accessibilityLabel("重试加载目录")
                    .accessibilityHint(path)
                }

            case .loaded(let entries):
                if entries.isEmpty {
                    Text("空目录")
                        .font(.subheadline)
                        .foregroundStyle(.secondary)
                        .accessibilityLabel("空目录")
                } else {
                    ForEach(entries) { entry in
                        WorkspaceTreeEntryView(
                            entry: entry,
                            model: model,
                            home: home,
                            agentId: agentId,
                            agentName: agentName
                        )
                    }
                }
            }
        }
    }
}
