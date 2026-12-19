import Foundation
import Testing
@testable import LimeAgent

final class AgentActionStub: @unchecked Sendable {
    let server: StubServer
    private let responses: LockedBox<[String: StubOutcome]>

    init() {
        let responses = LockedBox<[String: StubOutcome]>([:])
        let server = StubServer(responder: { request in
            let key = "\(request.httpMethod ?? "GET") \(request.url?.path ?? "")"
            return responses.withLock { map in
                guard let outcome = map[key] else {
                    return .failure(URLError(.badServerResponse))
                }
                return outcome
            }
        })
        self.server = server
        self.responses = responses
    }

    func set(_ method: String, _ path: String, _ outcome: StubOutcome) {
        responses.withLock { $0["\(method) \(path)"] = outcome }
    }

    func setJSON(
        _ method: String,
        _ path: String,
        _ body: String,
        status: Int = 200
    ) {
        set(method, path, .json(body, status: status))
    }

    func requests(_ method: String, _ path: String) -> [URLRequest] {
        server.requests.filter {
            $0.httpMethod == method && $0.url?.path == path
        }
    }
}

@MainActor
@Suite("Agent sync, copy and archive")
struct AgentActionsTests {
    private let baseAddress = "http://192.168.1.20:8787"

    private func makeConnection(_ server: StubServer) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            addressStore: FakeAddressStore(address: baseAddress),
            session: server.makeSession()
        )
    }

    private func makeApp(_ stub: AgentActionStub) -> AppModel {
        AppModel(
            tokenStore: FakeTokenStore(stored: "secret-token"),
            addressStore: FakeAddressStore(address: baseAddress),
            session: stub.server.makeSession()
        )
    }

    private func detailBody(
        id: String,
        name: String,
        description: String = "研究并整理资料",
        model: String = "sonnet"
    ) -> String {
        #"""
        {"agent":{"config":{
          "id":"\#(id)","name":"\#(name)","description":"\#(description)","model":"\#(model)",
          "thinking":"high","tools":["read_file"],"prompt":"提示词","promptMode":"append",
          "extensions":[],"skills":[],"kind":"conversational","runtime":"pi-sdk"
        },"unknownFields":{},"warnings":[]}}
        """#
    }

    // MARK: - Sync

    @Test func syncUpdatesDetailFromResponseAndShowsNotice() async throws {
        let stub = AgentActionStub()
        stub.setJSON(
            "GET",
            "/api/agents/research",
            detailBody(id: "research", name: "研究助理", description: "旧描述")
        )
        stub.setJSON(
            "POST",
            "/api/agents/research/sync",
            detailBody(id: "research", name: "研究助理", description: "已同步描述")
        )
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research"
        )
        await model.load()

        await model.sync()

        #expect(model.syncSuccessMessage == "同步成功。")
        #expect(model.syncError == nil)
        #expect(!model.isSyncing)
        guard case .loaded(let detail) = model.state else {
            Issue.record("同步后应保持已加载详情")
            return
        }
        #expect(detail.config.description == "已同步描述")
        let requests = stub.requests("POST", "/api/agents/research/sync")
        let request = try #require(requests.first)
        #expect(requests.count == 1)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(request.url?.absoluteString == "\(baseAddress)/api/agents/research/sync")
    }

    @Test func syncFailureShowsServerErrorAndHintAndKeepsDetail() async throws {
        let stub = AgentActionStub()
        stub.setJSON(
            "GET",
            "/api/agents/research",
            detailBody(id: "research", name: "研究助理", description: "原描述")
        )
        stub.setJSON(
            "POST",
            "/api/agents/research/sync",
            #"{"error":{"code":"SYNC_FAILED","message":"同步失败。","hint":"请检查 Agent 配置。"}}"#,
            status: 503
        )
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research"
        )
        await model.load()

        await model.sync()

        #expect(model.syncSuccessMessage == nil)
        #expect(model.syncError == LoadFailure(
            message: "同步失败。",
            hint: "请检查 Agent 配置。"
        ))
        #expect(!model.isSyncing)
        guard case .loaded(let detail) = model.state else {
            Issue.record("同步失败后应保留已加载详情")
            return
        }
        #expect(detail.config.description == "原描述")
    }

    @Test func syncRemainsInFlightAndIgnoresDuplicateCalls() async throws {
        let stub = AgentActionStub()
        stub.set("POST", "/api/agents/research/sync", .pending)
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research"
        )

        let task = Task { await model.sync() }
        await stub.server.waitForRequestCount(1)
        #expect(model.isSyncing)
        #expect(model.syncSuccessMessage == nil)

        await model.sync()
        #expect(stub.requests("POST", "/api/agents/research/sync").count == 1)

        task.cancel()
        await task.value
        #expect(!model.isSyncing)
    }

    // MARK: - Copy

    @Test func copyBlocksEmptyTargetIdAndShowsMessage() async throws {
        let stub = AgentActionStub()
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research"
        )
        model.openCopy()
        #expect(model.isCopySheetPresented)

        model.setCopyTargetId("   ")
        model.setCopyName("新名字")
        await model.submitCopy()

        #expect(model.copyFieldError == "请输入目标 id。")
        #expect(model.isCopySheetPresented)
        #expect(!model.isCopying)
        #expect(stub.server.requests.isEmpty)

        model.setCopyTargetId("research-copy")
        #expect(model.copyFieldError == nil)
    }

    @Test func copyOmitsNameWhenBlankAndNotifiesSuccess() async throws {
        let stub = AgentActionStub()
        stub.setJSON(
            "POST",
            "/api/agents/research/copy",
            detailBody(id: "research-copy", name: "研究助理 副本"),
            status: 201
        )
        var copied: AgentDetail?
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research",
            onCopySuccess: { copied = $0 }
        )
        model.openCopy()
        model.setCopyTargetId("  research-copy  ")
        model.setCopyName("   ")

        await model.submitCopy()

        #expect(!model.isCopySheetPresented)
        #expect(!model.isCopying)
        #expect(model.copyError == nil)
        #expect(model.copyFieldError == nil)
        #expect(copied?.config.id == "research-copy")
        #expect(copied?.config.name == "研究助理 副本")

        let requests = stub.requests("POST", "/api/agents/research/copy")
        let request = try #require(requests.first)
        #expect(requests.count == 1)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
        #expect(request.value(forHTTPHeaderField: "Content-Type") == "application/json")
        let json = try requestBodyJSON(request)
        #expect(json.keys.sorted() == ["targetId"])
        #expect(json["targetId"] as? String == "research-copy")
    }

    @Test func copySendsTrimmedNameWhenProvided() async throws {
        let stub = AgentActionStub()
        stub.setJSON(
            "POST",
            "/api/agents/research/copy",
            detailBody(id: "research-copy", name: "新名字"),
            status: 201
        )
        var copied: AgentDetail?
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research",
            onCopySuccess: { copied = $0 }
        )
        model.openCopy()
        model.setCopyTargetId("research-copy")
        model.setCopyName("  新名字  ")

        await model.submitCopy()

        #expect(copied?.config.name == "新名字")
        let request = try #require(
            stub.requests("POST", "/api/agents/research/copy").first
        )
        let json = try requestBodyJSON(request)
        #expect(json.keys.sorted() == ["name", "targetId"])
        #expect(json["targetId"] as? String == "research-copy")
        #expect(json["name"] as? String == "新名字")
    }

    @Test func copyFailureKeepsSheetOpenShowsHintAndAllowsRetry() async throws {
        let stub = AgentActionStub()
        stub.setJSON(
            "POST",
            "/api/agents/research/copy",
            #"{"error":{"code":"AGENT_EXISTS","message":"Agent \"research-copy\" 已存在。","hint":"换一个目标 id。"}}"#,
            status: 409
        )
        var copied: AgentDetail?
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research",
            onCopySuccess: { copied = $0 }
        )
        model.openCopy()
        model.setCopyTargetId("research-copy")

        await model.submitCopy()

        #expect(model.isCopySheetPresented)
        #expect(!model.isCopying)
        #expect(model.copyError == LoadFailure(
            message: "Agent \"research-copy\" 已存在。",
            hint: "换一个目标 id。"
        ))
        #expect(copied == nil)
        #expect(stub.requests("POST", "/api/agents/research/copy").count == 1)

        stub.setJSON(
            "POST",
            "/api/agents/research/copy",
            detailBody(id: "research-copy-2", name: "研究助理 副本"),
            status: 201
        )
        model.setCopyTargetId("research-copy-2")
        await model.submitCopy()

        #expect(!model.isCopySheetPresented)
        #expect(model.copyError == nil)
        #expect(copied?.config.id == "research-copy-2")
        #expect(stub.requests("POST", "/api/agents/research/copy").count == 2)
    }

    @Test func copyInFlightBlocksCloseAndOtherDialogs() async throws {
        let stub = AgentActionStub()
        stub.set("POST", "/api/agents/research/copy", .pending)
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research"
        )
        model.openCopy()
        model.setCopyTargetId("research-copy")

        let task = Task { await model.submitCopy() }
        await stub.server.waitForRequestCount(1)

        #expect(model.isCopying)
        #expect(model.isCopySheetPresented)
        model.closeCopy()
        #expect(model.isCopySheetPresented)
        model.openArchive()
        #expect(!model.isArchiveDialogPresented)

        task.cancel()
        await task.value
        #expect(!model.isCopying)
        #expect(model.isCopySheetPresented)
        #expect(model.copyError == nil)
    }

    // MARK: - Archive

    @Test func archiveCancelClosesDialogWithoutCallingAPI() async throws {
        let stub = AgentActionStub()
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research"
        )

        model.openArchive()
        #expect(model.isArchiveDialogPresented)
        model.closeArchive()

        #expect(!model.isArchiveDialogPresented)
        #expect(model.archiveError == nil)
        #expect(stub.server.requests.isEmpty)
    }

    @Test func archiveConfirmCallsDeleteAndNotifiesSuccess() async throws {
        let stub = AgentActionStub()
        stub.setJSON("DELETE", "/api/agents/research", #"{"ok":true}"#)
        var archiveCount = 0
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research",
            onArchiveSuccess: { archiveCount += 1 }
        )
        model.openArchive()

        await model.confirmArchive()

        #expect(!model.isArchiveDialogPresented)
        #expect(!model.isArchiving)
        #expect(model.archiveError == nil)
        #expect(archiveCount == 1)
        let requests = stub.requests("DELETE", "/api/agents/research")
        let request = try #require(requests.first)
        #expect(requests.count == 1)
        #expect(request.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")
    }

    @Test func archiveFailureKeepsDialogOpenShowsErrorAndAllowsRetry() async throws {
        let stub = AgentActionStub()
        stub.setJSON(
            "DELETE",
            "/api/agents/research",
            #"{"error":{"code":"AGENT_NOT_FOUND","message":"Agent 不存在。","hint":"刷新列表后重试。"}}"#,
            status: 404
        )
        var archiveCount = 0
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research",
            onArchiveSuccess: { archiveCount += 1 }
        )
        model.openArchive()

        await model.confirmArchive()

        #expect(model.isArchiveDialogPresented)
        #expect(!model.isArchiving)
        #expect(model.archiveError == LoadFailure(
            message: "Agent 不存在。",
            hint: "刷新列表后重试。"
        ))
        #expect(archiveCount == 0)

        stub.setJSON("DELETE", "/api/agents/research", #"{"ok":true}"#)
        await model.confirmArchive()

        #expect(!model.isArchiveDialogPresented)
        #expect(model.archiveError == nil)
        #expect(archiveCount == 1)
        #expect(stub.requests("DELETE", "/api/agents/research").count == 2)
    }

    @Test func archiveInFlightBlocksCloseAndOtherDialogs() async throws {
        let stub = AgentActionStub()
        stub.set("DELETE", "/api/agents/research", .pending)
        let model = AgentDetailModel(
            connection: makeConnection(stub.server),
            agentId: "research"
        )
        model.openArchive()

        let task = Task { await model.confirmArchive() }
        await stub.server.waitForRequestCount(1)

        #expect(model.isArchiving)
        #expect(model.isArchiveDialogPresented)
        model.closeArchive()
        #expect(model.isArchiveDialogPresented)
        model.openCopy()
        #expect(!model.isCopySheetPresented)

        task.cancel()
        await task.value
        #expect(!model.isArchiving)
        #expect(model.isArchiveDialogPresented)
        #expect(model.archiveError == nil)
    }

    // MARK: - Navigation and list refresh

    @Test func copySuccessReplacesDetailRouteAndRefreshesAgentsList() async throws {
        let stub = AgentActionStub()
        stub.setJSON(
            "POST",
            "/api/agents/research/copy",
            detailBody(id: "research-copy", name: "研究助理 副本"),
            status: 201
        )
        stub.setJSON(
            "GET",
            "/api/agents",
            #"{"agents":[{"id":"research","name":"研究助理","description":"d","model":"sonnet"},{"id":"research-copy","name":"研究助理 副本","description":"d","model":"sonnet"}]}"#
        )
        let app = makeApp(stub)
        let home = try #require(app.home)
        home.selectedTab = .agents
        home.agentsPath = [.detail(agentId: "research", agentName: "研究助理")]
        let model = home.makeAgentDetailModel(agentId: "research")

        model.openCopy()
        model.setCopyTargetId("research-copy")
        await model.submitCopy()

        #expect(home.selectedTab == .agents)
        #expect(home.agentsPath == [
            .detail(agentId: "research-copy", agentName: "研究助理 副本"),
        ])
        await waitUntil {
            if case .loaded(let agents) = home.agentsList.state {
                return agents.map(\.id) == ["research", "research-copy"]
            }
            return false
        }
        let requests = stub.requests("GET", "/api/agents")
        #expect(requests.count == 1)
    }

    @Test func copySuccessFromSessionsDetailReplacesDetailRouteOnSessionsStack() async throws {
        let stub = AgentActionStub()
        stub.setJSON(
            "POST",
            "/api/agents/research/copy",
            detailBody(id: "research-copy", name: "研究助理 副本"),
            status: 201
        )
        stub.setJSON("GET", "/api/agents", #"{"agents":[]}"#)
        let app = makeApp(stub)
        let home = try #require(app.home)
        let chatRoute = SessionsRoute.chat(
            agentId: "research",
            agentName: "研究助理",
            sessionId: "s1"
        )
        home.selectedTab = .sessions
        home.sessionsPath = [
            chatRoute,
            .detail(agentId: "research", agentName: "研究助理"),
        ]
        home.agentsPath = [.detail(agentId: "writer", agentName: "文档编辑")]
        let model = home.makeAgentDetailModel(agentId: "research")

        model.openCopy()
        model.setCopyTargetId("research-copy")
        await model.submitCopy()

        #expect(home.selectedTab == .sessions)
        #expect(home.sessionsPath == [
            chatRoute,
            .detail(agentId: "research-copy", agentName: "研究助理 副本"),
        ])
        #expect(home.agentsPath == [.detail(agentId: "writer", agentName: "文档编辑")])
    }

    @Test func archiveSuccessReturnsToAgentsListAndRefreshes() async throws {
        let stub = AgentActionStub()
        stub.setJSON("DELETE", "/api/agents/research", #"{"ok":true}"#)
        stub.setJSON(
            "GET",
            "/api/agents",
            #"{"agents":[{"id":"writer","name":"文档编辑","description":"d","model":"haiku"}]}"#
        )
        let app = makeApp(stub)
        let home = try #require(app.home)
        home.selectedTab = .agents
        home.agentsPath = [
            .detail(agentId: "research", agentName: "研究助理"),
            .detail(agentId: "research-2", agentName: "研究助理 2"),
        ]
        let model = home.makeAgentDetailModel(agentId: "research")

        model.openArchive()
        await model.confirmArchive()

        #expect(home.selectedTab == .agents)
        #expect(home.agentsPath.isEmpty)
        await waitUntil {
            if case .loaded(let agents) = home.agentsList.state {
                return agents.map(\.id) == ["writer"]
            }
            return false
        }
        #expect(stub.requests("GET", "/api/agents").count == 1)
    }

    @Test func archiveFromSessionsDetailPopsDetailBeforeShowingAgentsList() async throws {
        let stub = AgentActionStub()
        stub.setJSON("DELETE", "/api/agents/research", #"{"ok":true}"#)
        stub.setJSON("GET", "/api/agents", #"{"agents":[]}"#)
        let app = makeApp(stub)
        let home = try #require(app.home)
        home.selectedTab = .sessions
        home.sessionsPath = [
            .chat(agentId: "research", agentName: "研究助理", sessionId: "s1"),
            .detail(agentId: "research", agentName: "研究助理"),
        ]
        home.agentsPath = [.detail(agentId: "research", agentName: "研究助理")]
        let model = home.makeAgentDetailModel(agentId: "research")

        model.openArchive()
        await model.confirmArchive()

        #expect(home.selectedTab == .agents)
        #expect(home.agentsPath.isEmpty)
        #expect(home.sessionsPath == [
            .chat(agentId: "research", agentName: "研究助理", sessionId: "s1"),
        ])
    }
}
