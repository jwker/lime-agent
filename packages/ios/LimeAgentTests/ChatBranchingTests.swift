import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Chat branching")
struct ChatBranchingTests {
    private let baseAddress = "http://192.168.1.20:8787"

    private func makeConnection(server: StubServer) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            session: server.makeSession()
        )
    }

    @Test func branchAPIsSendExpectedRequestsAndDecodeResponses() async throws {
        let treeJSON = #"""
        {
          "roots": [
            {
              "entryId":"u1","kind":"user_message","text":"第一个问题","createdAt":"2026-12-20T08:00:01.000Z","isActive":true,"isCurrent":false,
              "children":[
                {"entryId":"a1","kind":"assistant_message","text":"第一段回答","isActive":true,"isCurrent":true,"children":[]}
              ]
            }
          ],
          "activeLeafId": "a1"
        }
        """#
        let server = StubServer { request in
            let method = request.httpMethod ?? "GET"
            let path = request.url?.path ?? ""
            if method == "GET", path.hasSuffix("/tree") {
                return .json(treeJSON)
            }
            if method == "POST", path.hasSuffix("/tree/navigate") {
                return .json(#"{"editorText":"第二个问题"}"#)
            }
            if method == "POST", path.hasSuffix("/fork") {
                return .json(
                    #"{"editorText":"第二个问题","session":{"id":"fork-1","name":"原会话（分支）","nameSource":"custom","createdAt":"2026-12-21T08:00:00.000Z","running":false}}"#
                )
            }
            if method == "POST", path.hasSuffix("/clone") {
                return .json(
                    #"{"session":{"id":"clone-1","name":"原会话（副本）","nameSource":"custom","createdAt":"2026-12-21T08:00:01.000Z","running":false}}"#
                )
            }
            return .failure(URLError(.badServerResponse))
        }
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: "s1"
        )

        let tree = try await model.fetchChatTree(showProcess: true)
        #expect(tree.activeLeafId == "a1")
        #expect(tree.roots.map(\.entryId) == ["u1"])
        #expect(tree.roots.first?.kind == .userMessage)
        #expect(tree.roots.first?.children.map(\.entryId) == ["a1"])

        let navigate = try await model.navigateChatTree(
            entryId: "u2",
            summarize: true
        )
        #expect(navigate.editorText == "第二个问题")

        let fork = try await model.forkChatSession(entryId: "u2")
        #expect(fork.editorText == "第二个问题")
        #expect(fork.session?.id == "fork-1")
        #expect(fork.session?.name == "原会话（分支）")
        #expect(fork.draft == nil)

        let clone = try await model.cloneChatSession()
        #expect(clone.session.id == "clone-1")
        #expect(clone.session.name == "原会话（副本）")

        let requests = server.requests
        #expect(requests.count == 4)
        let treeRequest = requests[0]
        #expect(treeRequest.httpMethod == "GET")
        #expect(
            treeRequest.url?.absoluteString
                == "\(baseAddress)/api/agents/coder/chat/sessions/s1/tree?process=1"
        )
        #expect(treeRequest.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")

        let navigateRequest = requests[1]
        #expect(navigateRequest.httpMethod == "POST")
        #expect(navigateRequest.url?.path == "/api/agents/coder/chat/sessions/s1/tree/navigate")
        let navigateBody = try requestBodyJSON(navigateRequest)
        #expect(navigateBody["entryId"] as? String == "u2")
        #expect(navigateBody["summarize"] as? Bool == true)

        let forkRequest = requests[2]
        #expect(forkRequest.url?.path == "/api/agents/coder/chat/sessions/s1/fork")
        let forkBody = try requestBodyJSON(forkRequest)
        #expect(forkBody["entryId"] as? String == "u2")

        let cloneRequest = requests[3]
        #expect(cloneRequest.httpMethod == "POST")
        #expect(cloneRequest.url?.path == "/api/agents/coder/chat/sessions/s1/clone")
    }

    @Test func draftForkSendIncludesParentSessionAndBranchName() async throws {
        let stream = StubStream()
        let server = StubServer { request in
            if request.httpMethod == "POST",
               request.url?.path == "/api/agents/coder/chat/messages" {
                return .stream(stream)
            }
            return .failure(URLError(.badServerResponse))
        }
        let model = ChatModel(
            connection: makeConnection(server: server),
            agentId: "coder",
            sessionId: nil,
            pendingFork: ChatDraftFork(
                sourceSessionId: "source-session",
                sessionName: "原会话（分支）"
            )
        )
        model.load()

        #expect(model.send("修改后的提问"))
        await server.waitForRequestCount(1)
        let request = try #require(server.requests.first)
        let body = try requestBodyJSON(request)
        #expect(body["message"] as? String == "修改后的提问")
        #expect(body["parentSessionId"] as? String == "source-session")
        #expect(body["sessionName"] as? String == "原会话（分支）")
        #expect(body["sessionId"] == nil)

        stream.send(
            "event: turn_start\ndata: {\"type\":\"turn_start\",\"runId\":\"r1\",\"sessionId\":\"new-session\",\"userItem\":{\"type\":\"user_message\",\"id\":\"u1\",\"text\":\"修改后的提问\",\"createdAt\":\"2026-12-20T08:00:01.000Z\"}}\n\n"
        )
        await waitUntil { model.sessionId == "new-session" }

        stream.send(
            "event: turn_end\ndata: {\"type\":\"turn_end\",\"runId\":\"r1\",\"status\":\"completed\"}\n\n"
        )
        stream.finish()
        await waitUntil { !model.isRunning }
        model.cancel()
    }
}
