import SwiftUI

struct WorkspaceFilesView: View {
    let agentId: String
    let agentName: String
    let home: HomeModel

    @State private var model: WorkspaceTreeModel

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
        .navigationTitle(agentName)
        .navigationBarTitleDisplayMode(.inline)
        .toolbarBackground(.hidden, for: .navigationBar)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button {
                    home.launch { await model.refresh() }
                } label: {
                    if model.isRefreshing {
                        ProgressView()
                            .controlSize(.small)
                    } else {
                        Image(systemName: "arrow.clockwise")
                    }
                }
                .accessibilityLabel("刷新")
                .disabled(model.isRefreshing)
            }
        }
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

    private var emptyView: some View {
        ScrollView {
            VStack(spacing: 8) {
                Image(systemName: "folder")
                    .font(.system(size: 27, weight: .medium))
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 62, height: 62)
                    .limeGlassCard(cornerRadius: 20)
                    .padding(.bottom, 6)

                Text("目录为空")
                    .font(.system(size: 17, weight: .bold))
                    .foregroundStyle(LimeTheme.ink)

                Text("让 Agent 在对话中生成文件后，这里会显示 workspace 目录的内容。")
                    .font(.system(size: 13))
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
                    .lineSpacing(3)
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 34)
            .padding(.top, 96)
            .padding(.bottom, 120)
        }
    }

    private var treeView: some View {
        ScrollView {
            LazyVStack(spacing: 0) {
                ForEach(model.rows) { row in
                    rowView(row)
                }
            }
            .limeGlassCard(cornerRadius: 22)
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
                    .font(.system(size: 12.5))
                    .foregroundStyle(LimeTheme.ink2)
                Spacer(minLength: 0)
            }
            .padding(.leading, statusLeadingPadding(for: depth))
            .padding(.trailing, 12)
            .padding(.vertical, 10)
        case .empty(_, let depth):
            HStack(spacing: 8) {
                Text("空目录")
                    .font(.system(size: 12.5))
                    .foregroundStyle(LimeTheme.ink3)
                Spacer(minLength: 0)
            }
            .padding(.leading, statusLeadingPadding(for: depth))
            .padding(.trailing, 12)
            .padding(.vertical, 10)
        case .failed(let path, let depth, let failure):
            HStack(alignment: .center, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(failure.message)
                        .font(.system(size: 12.5))
                        .foregroundStyle(LimeTheme.ink)
                        .fixedSize(horizontal: false, vertical: true)
                    if let hint = failure.hint, !hint.isEmpty {
                        Text(hint)
                            .font(.system(size: 11.5))
                            .foregroundStyle(LimeTheme.ink2)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                Spacer(minLength: 6)
                Button("重试") {
                    home.launch { await model.retryDirectory(path: path) }
                }
                .font(.system(size: 12, weight: .semibold))
                .buttonStyle(.glass)
                .controlSize(.small)
                .tint(LimeTheme.ink)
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
            HStack(spacing: 8) {
                Group {
                    if entry.isDirectory {
                        Image(systemName: model.isExpanded(entry.path) ? "chevron.down" : "chevron.right")
                            .font(.system(size: 11, weight: .semibold))
                            .foregroundStyle(LimeTheme.ink3)
                    } else {
                        Color.clear
                    }
                }
                .frame(width: 12, height: 16)

                Image(systemName: WorkspacePresentation.iconName(for: entry))
                    .font(.system(size: 14))
                    .foregroundStyle(entry.isDirectory ? LimeTheme.ink2 : LimeTheme.ink)
                    .frame(width: 18)

                Text(entry.name)
                    .font(.system(size: 14))
                    .foregroundStyle(LimeTheme.ink)
                    .lineLimit(1)
                    .truncationMode(.middle)

                Spacer(minLength: 6)

                if !entry.isDirectory {
                    Text(WorkspacePresentation.formatFileSize(entry.fileSize))
                        .font(.system(size: 11, design: .monospaced))
                        .foregroundStyle(LimeTheme.ink3)
                        .fixedSize()
                }

                Text(WorkspacePresentation.typeLabel(for: entry))
                    .font(.system(size: 11, weight: .medium))
                    .foregroundStyle(LimeTheme.ink2)
                    .fixedSize()
            }
            .padding(.leading, leadingPadding(for: depth))
            .padding(.trailing, 12)
            .padding(.vertical, 11)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .overlay(alignment: .bottom) {
            Rectangle()
                .fill(LimeTheme.line)
                .frame(height: 0.5)
                .padding(.leading, leadingPadding(for: depth))
        }
    }

    private func leadingPadding(for depth: Int) -> CGFloat {
        12 + CGFloat(depth) * 16
    }

    private func statusLeadingPadding(for depth: Int) -> CGFloat {
        leadingPadding(for: depth) + 20
    }
}
