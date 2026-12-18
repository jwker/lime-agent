import SwiftUI

struct WorkspaceFilesView: View {
    let agentId: String
    let agentName: String
    let home: HomeModel

    @State private var model: WorkspaceTreeModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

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
                            .limeFont(14, weight: .semibold)
                        Text(agentName)
                            .limeFont(14)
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
        VStack(spacing: 10) {
            ProgressView()
            Text("正在加载目录…")
                .limeFont(13)
                .foregroundStyle(LimeTheme.ink2)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .accessibilityElement(children: .combine)
        .accessibilityLabel("正在加载目录")
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ScrollView {
            LoadFailureCard(failure: failure, onRetry: {
                home.launch { await model.load() }
            })
        }
    }

    private var emptyView: some View {
        ScrollView {
            VStack(spacing: 8) {
                Image(systemName: "folder")
                    .limeFont(27, weight: .medium)
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 62, height: 62)
                    .limeGlassCard(cornerRadius: 20)
                    .padding(.bottom, 6)
                    .accessibilityHidden(true)

                Text("目录为空")
                    .limeFont(17, weight: .bold)
                    .foregroundStyle(LimeTheme.ink)

                Text("让 Agent 在会话中生成文件后，这里会显示 workspace 目录的内容。")
                    .limeFont(13)
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
                    .lineSpacing(3)
            }
            .limeReadableWidth(560)
            .padding(.horizontal, 34)
            .padding(.top, 96)
            .padding(.bottom, 120)
        }
    }

    private var treeView: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 5) {
                    Image(systemName: "folder")
                        .limeFont(11, weight: .medium)
                        .foregroundStyle(LimeTheme.ink3)
                        .accessibilityHidden(true)
                    Text("workspace")
                        .limeFont(11.5, design: .monospaced)
                        .foregroundStyle(LimeTheme.ink2)
                }
                .padding(.horizontal, 4)
                .padding(.bottom, 10)
                .accessibilityElement(children: .combine)
                .accessibilityLabel("workspace 目录")

                LazyVStack(spacing: 0) {
                    ForEach(model.rows) { row in
                        rowView(row)
                    }
                }
                .limeGlassCard(cornerRadius: 22)
            }
            .limeReadableWidth(LimeLayout.previewMaxWidth)
            .padding(.horizontal, 16)
            .padding(.top, 8)
            .padding(.bottom, 24)
        }
    }

    @ViewBuilder
    private func rowView(_ row: WorkspaceTreeRow) -> some View {
        switch row {
        case .entry(let entry, let depth):
            entryRow(entry, depth: depth)
        case .loading(_, let depth):
            HStack(spacing: 8) {
                ProgressView()
                    .controlSize(.small)
                Text("加载中…")
                    .limeFont(12.5)
                    .foregroundStyle(LimeTheme.ink2)
                Spacer(minLength: 0)
            }
            .padding(.leading, statusLeadingPadding(for: depth))
            .padding(.trailing, 12)
            .padding(.vertical, 10)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("正在加载目录")
        case .empty(_, let depth):
            HStack(spacing: 8) {
                Text("空目录")
                    .limeFont(12.5)
                    .foregroundStyle(LimeTheme.ink3)
                Spacer(minLength: 0)
            }
            .padding(.leading, statusLeadingPadding(for: depth))
            .padding(.trailing, 12)
            .padding(.vertical, 10)
            .accessibilityElement(children: .combine)
            .accessibilityLabel("空目录")
        case .failed(let path, let depth, let failure):
            HStack(alignment: .center, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(failure.message)
                        .limeFont(12.5)
                        .foregroundStyle(LimeTheme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    if let hint = failure.hint, !hint.isEmpty {
                        Text(hint)
                            .limeFont(11.5)
                            .foregroundStyle(LimeTheme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 6)
                Button {
                    home.launch { await model.retryDirectory(path: path) }
                } label: {
                    Text("重试")
                        .limeFont(12, weight: .semibold)
                        .padding(.vertical, 6)
                        .padding(.horizontal, 4)
                        .frame(minHeight: 32)
                }
                .buttonStyle(.glass)
                .controlSize(.small)
                .tint(LimeTheme.ink)
                .accessibilityLabel("重试加载目录")
                .accessibilityHint(path)
            }
            .padding(.leading, statusLeadingPadding(for: depth))
            .padding(.trailing, 12)
            .padding(.vertical, 9)
        }
    }

    private func entryRow(_ entry: WorkspaceEntry, depth: Int) -> some View {
        Button {
            if entry.isDirectory {
                home.launch { await model.toggleDirectory(entry) }
            } else {
                home.openWorkspaceFile(
                    agentId: agentId,
                    agentName: agentName,
                    path: entry.path
                )
            }
        } label: {
            HStack(alignment: dynamicTypeSize.isAccessibilitySize ? .top : .center, spacing: 8) {
                Image(systemName: WorkspacePresentation.iconName(for: entry))
                    .limeFont(14)
                    .foregroundStyle(entry.isDirectory ? LimeTheme.ink2 : LimeTheme.ink)
                    .frame(width: 18)

                VStack(alignment: .leading, spacing: 2) {
                    entryName(entry, expanded: dynamicTypeSize.isAccessibilitySize)
                    entrySubtitle(entry)
                }
                .frame(maxWidth: .infinity, alignment: .leading)

                if !entry.isDirectory {
                    entryTypeChip(entry)
                }

                Image(systemName: disclosureIcon(for: entry))
                    .limeFont(11, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink3)
                    .accessibilityHidden(true)
            }
            .padding(.leading, leadingPadding(for: depth))
            .padding(.trailing, 12)
            .padding(.vertical, 11)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(entryAccessibilityLabel(entry))
        .accessibilityValue(entryAccessibilityValue(entry))
        .accessibilityHint(entryAccessibilityHint(entry))
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(LimeTheme.line)
                .frame(height: 0.5)
                .padding(.leading, leadingPadding(for: depth))
        }
    }

    private func entryName(_ entry: WorkspaceEntry, expanded: Bool) -> some View {
        Text(entry.name)
            .limeFont(14)
            .foregroundStyle(LimeTheme.ink)
            .lineLimit(expanded ? nil : 2)
            .fixedSize(horizontal: false, vertical: expanded)
            .truncationMode(.middle)
            .multilineTextAlignment(.leading)
    }

    private func entrySubtitle(_ entry: WorkspaceEntry) -> some View {
        Text(
            entry.isDirectory
                ? "文件夹"
                : WorkspacePresentation.formatFileSize(entry.fileSize)
        )
        .limeFont(11.5)
        .foregroundStyle(LimeTheme.ink2)
        .fixedSize(horizontal: false, vertical: true)
    }

    private func entryTypeChip(_ entry: WorkspaceEntry) -> some View {
        Text(WorkspacePresentation.typeLabel(for: entry))
            .limeFont(11, weight: .semibold)
            .foregroundStyle(LimeTheme.ink2)
            .multilineTextAlignment(.center)
            .fixedSize(horizontal: false, vertical: true)
            .padding(.horizontal, 8)
            .padding(.vertical, 4)
            .frame(minHeight: 24)
            .background(
                RoundedRectangle(cornerRadius: 10, style: .continuous)
                    .fill(LimeTheme.chipBackground)
            )
            .accessibilityHidden(true)
    }

    private func disclosureIcon(for entry: WorkspaceEntry) -> String {
        if entry.isDirectory {
            return model.isExpanded(entry.path) ? "chevron.down" : "chevron.right"
        }
        return "chevron.right"
    }

    private func entryAccessibilityLabel(_ entry: WorkspaceEntry) -> String {
        var parts = [entry.name]
        if entry.isDirectory {
            parts.append("文件夹")
        } else {
            parts.append(WorkspacePresentation.typeLabel(for: entry))
            parts.append(WorkspacePresentation.formatFileSize(entry.fileSize))
        }
        return parts.joined(separator: "，")
    }

    private func entryAccessibilityValue(_ entry: WorkspaceEntry) -> String {
        guard entry.isDirectory else { return "" }
        return model.isExpanded(entry.path) ? "已展开" : "已折叠"
    }

    private func entryAccessibilityHint(_ entry: WorkspaceEntry) -> String {
        if entry.isDirectory {
            return model.isExpanded(entry.path) ? "收起目录" : "展开目录"
        }
        return "打开文件预览页"
    }

    private func leadingPadding(for depth: Int) -> CGFloat {
        12 + CGFloat(depth) * 16
    }

    private func statusLeadingPadding(for depth: Int) -> CGFloat {
        leadingPadding(for: depth) + 20
    }
}
