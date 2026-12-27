import SwiftUI

private enum TrashConfirmAction: Identifiable {
    case delete(ChatTrashItem)
    case clear

    var id: String {
        switch self {
        case .delete(let item):
            return "delete-\(item.id)"
        case .clear:
            return "clear"
        }
    }

    var title: String {
        switch self {
        case .delete:
            return "永久删除会话？"
        case .clear:
            return "清空回收站？"
        }
    }

    var message: String {
        switch self {
        case .delete(let item):
            return "永久删除会话「\(item.name)」？永久删除后无法恢复。"
        case .clear:
            return "清空回收站中的所有会话？永久删除后无法恢复。"
        }
    }

    var confirmLabel: String {
        switch self {
        case .delete:
            return "永久删除"
        case .clear:
            return "清空回收站"
        }
    }
}

struct TrashView: View {
    let home: HomeModel
    @State private var model: TrashModel
    @State private var confirmAction: TrashConfirmAction?

    init(home: HomeModel, model: TrashModel? = nil) {
        self.home = home
        _model = State(initialValue: model ?? home.makeTrashModel())
    }

    var body: some View {
        NavigationStack {
            ZStack {
                LimeAmbientBackground()
                content
            }
            .navigationTitle("回收站")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Button("关闭") {
                        home.isTrashPresented = false
                    }
                    .accessibilityLabel("关闭回收站")
                }
                ToolbarItem(placement: .topBarTrailing) {
                    Button("清空回收站", role: .destructive) {
                        confirmAction = .clear
                    }
                    .disabled(model.items.isEmpty || model.isClearing || model.busyItemId != nil)
                    .accessibilityLabel("清空回收站")
                }
            }
        }
        .task { await model.load() }
        .confirmationDialog(
            confirmAction?.title ?? "",
            isPresented: Binding(
                get: { confirmAction != nil },
                set: { visible in
                    if !visible { confirmAction = nil }
                }
            ),
            titleVisibility: .visible,
            presenting: confirmAction
        ) { action in
            Button(action.confirmLabel, role: .destructive) {
                run(action)
            }
            Button("取消", role: .cancel) {
                confirmAction = nil
            }
        } message: { action in
            Text(action.message)
        }
        .alert(
            "操作失败",
            isPresented: Binding(
                get: { model.actionError != nil },
                set: { visible in
                    if !visible { model.clearActionError() }
                }
            ),
            presenting: model.actionError
        ) { _ in
            Button("好", role: .cancel) {
                model.clearActionError()
            }
        } message: { failure in
            Text(failure.displayText)
        }
    }

    @ViewBuilder
    private var content: some View {
        switch model.state {
        case .loading:
            ProgressView("正在加载回收站…")
                .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .failed(let failure):
            failedView(failure)
        case .loaded(let items):
            if items.isEmpty {
                ContentUnavailableView {
                    Label("回收站为空", systemImage: "trash")
                } description: {
                    Text("删除的会话会出现在这里，可以恢复或永久删除。")
                }
                .frame(maxWidth: .infinity, maxHeight: .infinity)
            } else {
                listView(items)
            }
        }
    }

    private func failedView(_ failure: LoadFailure) -> some View {
        ContentUnavailableView {
            Label("无法加载回收站", systemImage: "exclamationmark.triangle")
        } description: {
            Text(failure.displayText)
        } actions: {
            Button("重试") {
                Task { await model.load() }
            }
            .buttonStyle(.glassProminent)
            .tint(LimeTheme.accent)
            .accessibilityLabel("重试加载回收站")
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    private func listView(_ items: [ChatTrashItem]) -> some View {
        List {
            ForEach(items) { item in
                TrashItemRow(
                    item: item,
                    isBusy: model.isClearing || model.busyItemId != nil,
                    onRestore: {
                        Task { await model.restore(item) }
                    },
                    onDelete: {
                        confirmAction = .delete(item)
                    }
                )
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
    }

    private func run(_ action: TrashConfirmAction) {
        confirmAction = nil
        Task { @MainActor in
            // 等待系统确认弹窗完成收起后再发起请求，避免失败提示被正在关闭的弹窗吞掉。
            try? await Task.sleep(for: .milliseconds(300))
            switch action {
            case .delete(let item):
                await model.deletePermanently(item)
            case .clear:
                await model.clearAll()
            }
        }
    }
}

private struct TrashItemRow: View {
    let item: ChatTrashItem
    let isBusy: Bool
    let onRestore: () -> Void
    let onDelete: () -> Void

    var body: some View {
        HStack(alignment: .center, spacing: 12) {
            VStack(alignment: .leading, spacing: 4) {
                Text(item.name)
                    .limeFont(15, weight: .semibold)
                    .foregroundStyle(LimeTheme.ink)
                    .lineLimit(2)
                HStack(spacing: 5) {
                    AgentAvatarView(
                        agentId: item.agent.id,
                        icon: item.agent.icon,
                        size: 16
                    )
                    Text("\(item.agent.name) · 删除于 \(RelativeTime.format(item.deletedAt))")
                        .limeFont(12.5)
                        .foregroundStyle(LimeTheme.ink2)
                        .lineLimit(1)
                }
            }
            Spacer(minLength: 8)
            Button("恢复", action: onRestore)
                .buttonStyle(.bordered)
                .disabled(isBusy)
                .accessibilityLabel("恢复会话：\(item.name)")
            Button("永久删除", role: .destructive, action: onDelete)
                .buttonStyle(.bordered)
                .disabled(isBusy)
                .accessibilityLabel("永久删除会话：\(item.name)")
        }
        .padding(.vertical, 2)
    }
}
