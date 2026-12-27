import Foundation
import Testing
@testable import LimeAgent

private final class TrashStub: @unchecked Sendable {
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
@Suite("Session delete and trash")
struct SessionDeleteTests {
    private let baseAddress = "http://192.168.1.20:8787"

    private func makeConnection(_ server: StubServer) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            session: server.makeSession()
        )
    }

    private let sessionsJSON = #"""
    {"sessions":[
      {"id":"s1","name":"排查构建失败","createdAt":"2026-12-17T09:00:00.000Z","running":true,"agent":{"id":"coder","name":"代码助手"}},
      {"id":"s2","name":"重构登录流程","createdAt":"2026-12-16T08:30:00.000Z","running":false,"agent":{"id":"coder","name":"代码助手"}}
    ]}
    """#

    private let trashJSON = #"""
    {"items":[
      {"agent":{"id":"writer","name":"写作助手"},"sessionId":"t1","name":"已删除的写作会话","deletedAt":"2026-12-20T00:00:00.000Z"},
      {"agent":{"id":"direct-model","name":"直连模型"},"sessionId":"t2","name":"直连模型会话","deletedAt":"2026-12-19T00:00:00.000Z"}
    ]}
    """#

    private var s2: ChatSessionSummary {
        ChatSessionSummary(
            id: "s2",
            name: "重构登录流程",
            createdAt: "2026-12-16T08:30:00.000Z",
            running: false,
            agent: AgentTarget(id: "coder", name: "代码助手")
        )
    }

    private var s1: ChatSessionSummary {
        ChatSessionSummary(
            id: "s1",
            name: "排查构建失败",
            createdAt: "2026-12-17T09:00:00.000Z",
            running: true,
            agent: AgentTarget(id: "coder", name: "代码助手")
        )
    }

    private var trashItems: [ChatTrashItem] {
        [
            ChatTrashItem(
                agent: AgentTarget(id: "writer", name: "写作助手"),
                sessionId: "t1",
                name: "已删除的写作会话",
                deletedAt: "2026-12-20T00:00:00.000Z"
            ),
            ChatTrashItem(
                agent: AgentTarget(id: "direct-model", name: "直连模型"),
                sessionId: "t2",
                name: "直连模型会话",
                deletedAt: "2026-12-19T00:00:00.000Z"
            ),
        ]
    }

    @Test func deleteSessionCallsAPIAndRemovesFromList() async throws {
        let stub = TrashStub()
        stub.setJSON("GET", "/api/chat/sessions", sessionsJSON)
        stub.setJSON("DELETE", "/api/agents/coder/chat/sessions/s2", #"{"ok":true}"#)
        var deletedSessions: [ChatSessionSummary] = []
        let model = SessionListModel(
            connection: makeConnection(stub.server),
            onSessionDeleted: { deletedSessions.append($0) }
        )
        await model.load()

        let succeeded = await model.deleteSession(s2)

        #expect(succeeded)
        #expect(model.deleteError == nil)
        #expect(deletedSessions == [s2])
        guard case .loaded(let sessions) = model.state else {
            Issue.record("expected loaded state")
            return
        }
        #expect(sessions.map(\.id) == ["s1"])
        let request = try #require(
            stub.requests("DELETE", "/api/agents/coder/chat/sessions/s2").first
        )
        #expect(
            request.value(forHTTPHeaderField: "Authorization")
                == "Bearer secret-token"
        )
    }

    @Test func deleteRunningSessionIsRejectedWithoutRequest() async throws {
        let stub = TrashStub()
        stub.setJSON("GET", "/api/chat/sessions", sessionsJSON)
        let model = SessionListModel(connection: makeConnection(stub.server))
        await model.load()

        let succeeded = await model.deleteSession(s1)

        #expect(!succeeded)
        #expect(model.deleteError?.message == "当前会话正在运行，请先停止后再删除。")
        #expect(stub.requests("DELETE", "/api/agents/coder/chat/sessions/s1").isEmpty)
    }

    @Test func deleteFailureKeepsSessionAndSetsError() async throws {
        let stub = TrashStub()
        stub.setJSON("GET", "/api/chat/sessions", sessionsJSON)
        stub.setJSON(
            "DELETE",
            "/api/agents/coder/chat/sessions/s2",
            #"{"error":{"code":"DELETE_CHAT_SESSION_FAILED","message":"删除会话失败。","hint":"检查目录权限。"}}"#,
            status: 500
        )
        let model = SessionListModel(connection: makeConnection(stub.server))
        await model.load()

        let succeeded = await model.deleteSession(s2)

        #expect(!succeeded)
        #expect(
            model.deleteError
                == LoadFailure(message: "删除会话失败。", hint: "检查目录权限。")
        )
        guard case .loaded(let sessions) = model.state else {
            Issue.record("expected loaded state")
            return
        }
        #expect(sessions.map(\.id) == ["s1", "s2"])
    }

    @Test func trashModelLoadsItemsWithBearerToken() async throws {
        let stub = TrashStub()
        stub.setJSON("GET", "/api/chat/trash", trashJSON)
        let model = TrashModel(connection: makeConnection(stub.server))

        await model.load()

        #expect(model.state == .loaded(trashItems))
        let request = try #require(stub.requests("GET", "/api/chat/trash").first)
        #expect(
            request.value(forHTTPHeaderField: "Authorization")
                == "Bearer secret-token"
        )
    }

    @Test func restoreRemovesItemAndNotifies() async throws {
        let stub = TrashStub()
        stub.setJSON("GET", "/api/chat/trash", trashJSON)
        stub.setJSON("POST", "/api/chat/trash/writer/t1/restore", #"{"ok":true}"#)
        var restoredCount = 0
        let model = TrashModel(
            connection: makeConnection(stub.server),
            onRestored: { restoredCount += 1 }
        )
        await model.load()

        await model.restore(trashItems[0])

        #expect(model.items.map(\.id) == ["direct-model:t2"])
        #expect(restoredCount == 1)
        #expect(model.actionError == nil)
        #expect(stub.requests("POST", "/api/chat/trash/writer/t1/restore").count == 1)
    }

    @Test func permanentDeleteAndClearCallAPI() async throws {
        let stub = TrashStub()
        stub.setJSON("GET", "/api/chat/trash", trashJSON)
        stub.setJSON("DELETE", "/api/chat/trash/writer/t1", #"{"ok":true}"#)
        stub.setJSON("DELETE", "/api/chat/trash", #"{"ok":true}"#)
        let model = TrashModel(connection: makeConnection(stub.server))
        await model.load()

        await model.deletePermanently(trashItems[0])
        #expect(model.items.map(\.id) == ["direct-model:t2"])
        #expect(stub.requests("DELETE", "/api/chat/trash/writer/t1").count == 1)

        await model.clearAll()
        #expect(model.items.isEmpty)
        #expect(stub.requests("DELETE", "/api/chat/trash").count == 1)
    }

    @Test func trashActionFailureKeepsItemsAndSetsError() async throws {
        let stub = TrashStub()
        stub.setJSON("GET", "/api/chat/trash", trashJSON)
        stub.setJSON(
            "POST",
            "/api/chat/trash/writer/t1/restore",
            #"{"error":{"code":"CHAT_SESSION_CONFLICT","message":"会话已存在。","hint":"请先处理冲突。"}}"#,
            status: 409
        )
        let model = TrashModel(connection: makeConnection(stub.server))
        await model.load()

        await model.restore(trashItems[0])

        #expect(model.items == trashItems)
        #expect(model.actionError == LoadFailure(message: "会话已存在。", hint: "请先处理冲突。"))
        #expect(model.busyItemId == nil)

        model.clearActionError()
        #expect(model.actionError == nil)
    }
}
