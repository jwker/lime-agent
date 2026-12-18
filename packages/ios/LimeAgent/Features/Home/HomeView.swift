import SwiftUI

struct HomeView: View {
    @Bindable var model: HomeModel

    var body: some View {
        TabView(selection: $model.selectedTab) {
            Tab("会话", systemImage: "bubble.left.and.bubble.right", value: HomeModel.Tab.sessions) {
                NavigationStack(path: $model.sessionsPath) {
                    tabContent {
                        SessionListView(model: model.sessionList, home: model)
                    }
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button {
                                model.openAgentPicker()
                            } label: {
                                Image(systemName: "plus")
                            }
                            .accessibilityLabel("新建会话")
                        }
                    }
                    .navigationDestination(for: SessionsRoute.self) { route in
                        switch route {
                        case .chat(let agentId, let agentName, let sessionId):
                            ChatView(
                                agentId: agentId,
                                agentName: agentName,
                                sessionId: sessionId,
                                connection: model.connection,
                                sessionList: model.sessionList
                            )
                        }
                    }
                }
            }
            Tab("Agents", systemImage: "square.grid.2x2", value: HomeModel.Tab.agents) {
                NavigationStack(path: $model.agentsPath) {
                    tabContent(title: "Agents") {
                        PlaceholderTabContent(
                            icon: "square.grid.2x2",
                            title: "Agents 列表",
                            subtitle: "已创建的 Agent 将在这里显示。"
                        )
                    }
                    .toolbar {
                        ToolbarItem(placement: .topBarTrailing) {
                            Button {
                                model.openSettings()
                            } label: {
                                Image(systemName: "gearshape")
                            }
                            .accessibilityLabel("设置")
                        }
                    }
                }
            }
        }
        .tint(LimeTheme.ink)
        .sheet(isPresented: $model.isSettingsPresented) {
            SettingsView(model: model.settings, home: model)
        }
        .sheet(isPresented: $model.isAgentPickerPresented) {
            AgentPickerView(model: model.agentPicker, home: model)
        }
    }

    @ViewBuilder
    private func tabContent(title: String = "会话", @ViewBuilder content: () -> some View) -> some View {
        ZStack {
            LimeAmbientBackground()
            switch model.connection.state {
            case .connected:
                content()
            case .unreachable(let message):
                ConnectionErrorView(model: model, message: message)
            }
        }
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.large)
        .toolbarBackground(.hidden, for: .navigationBar)
    }
}

private struct PlaceholderTabContent: View {
    let icon: String
    let title: String
    let subtitle: String

    var body: some View {
        ScrollView {
            VStack(spacing: 12) {
                Image(systemName: icon)
                    .font(.system(size: 22, weight: .medium))
                    .foregroundStyle(LimeTheme.ink2)
                    .frame(width: 46, height: 46)
                    .background(
                        RoundedRectangle(cornerRadius: 14, style: .continuous)
                            .fill(LimeTheme.fieldBackground)
                    )
                Text(title)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(LimeTheme.ink)
                Text(subtitle)
                    .font(.system(size: 13))
                    .foregroundStyle(LimeTheme.ink2)
                    .multilineTextAlignment(.center)
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 20)
            .padding(.vertical, 30)
            .limeGlassCard(cornerRadius: 24)
            .padding(.horizontal, 16)
            .padding(.top, 12)
        }
        .scrollBounceBehavior(.basedOnSize)
    }
}
