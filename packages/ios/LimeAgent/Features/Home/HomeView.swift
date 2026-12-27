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
                                model.isTrashPresented = true
                            } label: {
                                Image(systemName: "trash")
                            }
                            .accessibilityLabel("回收站")
                        }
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
                        Group {
                            switch route {
                            case .chat(
                                let agentId,
                                let agentName,
                                let sessionId,
                                let isDirectModel,
                                let agentIcon,
                                let draftText,
                                let pendingFork
                            ):
                                ChatView(
                                    agentId: agentId,
                                    agentName: agentName,
                                    sessionId: sessionId,
                                    connection: model.connection,
                                    sessionList: model.sessionList,
                                    isDirectModel: isDirectModel,
                                    agentIcon: agentIcon,
                                    draftText: draftText,
                                    pendingFork: pendingFork,
                                    onSelectSession: { targetSessionId in
                                        model.switchChatSession(to: .chat(
                                            agentId: agentId,
                                            agentName: agentName,
                                            sessionId: targetSessionId,
                                            isDirectModel: isDirectModel,
                                            agentIcon: agentIcon
                                        ))
                                    },
                                    onOpenBranchSession: { targetSessionId, nextDraftText, nextPendingFork in
                                        model.switchChatSession(to: .chat(
                                            agentId: agentId,
                                            agentName: agentName,
                                            sessionId: targetSessionId,
                                            isDirectModel: isDirectModel,
                                            agentIcon: agentIcon,
                                            draftText: nextDraftText,
                                            pendingFork: nextPendingFork
                                        ))
                                    },
                                    onOpenAgentDetail: {
                                        model.showAgentDetail(
                                            agentId: agentId,
                                            agentName: agentName
                                        )
                                    },
                                    onOpenFiles: {
                                        model.openSessionFiles(
                                            agentId: agentId,
                                            agentName: agentName
                                        )
                                    }
                                )
                                .id(route)
                            case .detail(let agentId, let agentName):
                                AgentDetailView(
                                    agentId: agentId,
                                    agentName: agentName,
                                    home: model
                                )
                                .id(route)
                            case .edit(let agentId):
                                AgentFormView(mode: .edit(agentId: agentId), home: model)
                                    .id(route)
                            case .files(let agentId, let agentName):
                                WorkspaceFilesView(
                                    agentId: agentId,
                                    agentName: agentName,
                                    home: model
                                )
                                .id(route)
                            case .file(let agentId, let agentName, let path):
                                WorkspaceFilePreviewView(
                                    agentId: agentId,
                                    agentName: agentName,
                                    path: path,
                                    home: model
                                )
                                .id(route)
                            }
                        }
                        .toolbar(.hidden, for: .tabBar)
                    }
                }
            }
            Tab("Agents", systemImage: "square.grid.2x2", value: HomeModel.Tab.agents) {
                NavigationStack(path: $model.agentsPath) {
                    tabContent(title: "Agents") {
                        AgentsListView(model: model.agentsList, home: model)
                    }
                    .toolbar {
                        ToolbarItemGroup(placement: .topBarTrailing) {
                            Button {
                                model.openAgentCreate()
                            } label: {
                                Image(systemName: "plus")
                            }
                            .accessibilityLabel("新建 Agent")

                            Button {
                                model.openSettings()
                            } label: {
                                Image(systemName: "gearshape")
                            }
                            .accessibilityLabel("设置")
                        }
                    }
                    .navigationDestination(for: AgentsRoute.self) { route in
                        Group {
                            switch route {
                            case .detail(let agentId, let agentName):
                                AgentDetailView(
                                    agentId: agentId,
                                    agentName: agentName,
                                    home: model
                                )
                                .id(route)
                            case .create:
                                AgentFormView(mode: .create, home: model)
                                    .id(route)
                            case .edit(let agentId):
                                AgentFormView(mode: .edit(agentId: agentId), home: model)
                                    .id(route)
                            case .files(let agentId, let agentName):
                                WorkspaceFilesView(
                                    agentId: agentId,
                                    agentName: agentName,
                                    home: model
                                )
                                .id(route)
                            case .file(let agentId, let agentName, let path):
                                WorkspaceFilePreviewView(
                                    agentId: agentId,
                                    agentName: agentName,
                                    path: path,
                                    home: model
                                )
                                .id(route)
                            }
                        }
                        .toolbar(.hidden, for: .tabBar)
                    }
                }
            }
        }
        .tint(LimeTheme.ink)
        .tabViewStyle(.tabBarOnly)
        .tabBarMinimizeBehavior(.never)
        .sheet(isPresented: $model.isSettingsPresented) {
            SettingsView(model: model.settings, home: model)
        }
        .sheet(isPresented: $model.isAgentPickerPresented) {
            AgentPickerView(model: model.agentPicker, home: model)
        }
        .task(id: ObjectIdentifier(model)) {
            await model.sessionList.loadIfNeeded()
        }
        .sheet(isPresented: $model.isTrashPresented) {
            TrashView(home: model)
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
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarLeading) {
                Text(title)
                    .font(.system(size: 17, weight: .semibold))
                    .foregroundStyle(LimeTheme.ink)
                    .lineLimit(1)
                    .fixedSize(horizontal: true, vertical: false)
                    .accessibilityAddTraits(.isHeader)
            }
            .sharedBackgroundVisibility(.hidden)
        }
        .toolbarBackground(.hidden, for: .navigationBar)
    }
}
