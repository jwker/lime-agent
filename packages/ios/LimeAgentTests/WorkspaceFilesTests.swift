import Foundation
import Testing
import UIKit
@testable import LimeAgent

final class WorkspaceStub: @unchecked Sendable {
    let server: StubServer
    private let outcomes: LockedBox<[String: StubOutcome]>
    private let sequences: LockedBox<[String: [StubOutcome]]>

    init() {
        let outcomes = LockedBox<[String: StubOutcome]>([:])
        let sequences = LockedBox<[String: [StubOutcome]]>([:])
        let server = StubServer(responder: { request in
            let key = Self.key(request)
            let sequenced = sequences.withLock { map -> StubOutcome? in
                guard var list = map[key], !list.isEmpty else { return nil }
                let next = list.removeFirst()
                map[key] = list
                return next
            }
            if let sequenced {
                return sequenced
            }
            return outcomes.withLock { $0[key] } ?? .failure(URLError(.badServerResponse))
        })
        self.server = server
        self.outcomes = outcomes
        self.sequences = sequences
    }

    static func key(_ request: URLRequest) -> String {
        let method = request.httpMethod ?? "GET"
        let path = request.url?.path(percentEncoded: true) ?? ""
        let query = request.url?.query.map { "?\($0)" } ?? ""
        return "\(method) \(path)\(query)"
    }

    func set(_ method: String, _ pathWithQuery: String, _ outcome: StubOutcome) {
        outcomes.withLock { $0["\(method) \(pathWithQuery)"] = outcome }
    }

    func setJSON(
        _ method: String,
        _ pathWithQuery: String,
        _ body: String,
        status: Int = 200,
        headers: [String: String] = [:]
    ) {
        set(
            method,
            pathWithQuery,
            .response(
                status: status,
                headers: ["Content-Type": "application/json"].merging(headers) { _, new in new },
                body: Data(body.utf8)
            )
        )
    }

    func setSequence(_ method: String, _ pathWithQuery: String, _ sequence: [StubOutcome]) {
        sequences.withLock { $0["\(method) \(pathWithQuery)"] = sequence }
    }

    func requests(_ method: String, _ pathWithQuery: String) -> [URLRequest] {
        server.requests.filter { Self.key($0) == "\(method) \(pathWithQuery)" }
    }

    func requests(path: String) -> [URLRequest] {
        server.requests.filter { $0.url?.path(percentEncoded: true) == path }
    }
}

@MainActor
@Suite("Workspace files and image preview")
struct WorkspaceFilesTests {
    private let baseAddress = "http://192.168.1.20:8787"

    private func makeSession(_ stub: WorkspaceStub) -> URLSession {
        stub.server.makeSession()
    }

    private func makeConnection(_ stub: WorkspaceStub, session: URLSession? = nil) -> ConnectionModel {
        ConnectionModel(
            serverAddress: baseAddress,
            token: "secret-token",
            addressStore: FakeAddressStore(address: baseAddress),
            session: session ?? makeSession(stub)
        )
    }

    private func makeApp(_ stub: WorkspaceStub, session: URLSession? = nil) -> AppModel {
        AppModel(
            tokenStore: FakeTokenStore(stored: "secret-token"),
            addressStore: FakeAddressStore(address: baseAddress),
            session: session ?? makeSession(stub)
        )
    }

    private func treeJSON(path: String = "", entries: [String]) -> String {
        let joined = entries.joined(separator: ",")
        return "{\"path\":\"\(path)\",\"entries\":[\(joined)]}"
    }

    private func dirJSON(_ name: String, _ path: String) -> String {
        "{\"name\":\"\(name)\",\"path\":\"\(path)\",\"type\":\"directory\"}"
    }

    private func fileJSON(
        _ name: String,
        _ path: String,
        size: Int,
        previewType: String
    ) -> String {
        "{\"name\":\"\(name)\",\"path\":\"\(path)\",\"type\":\"file\",\"size\":\(size),\"previewType\":\"\(previewType)\"}"
    }

    // MARK: - Tree loading

    @Test func rootLoadsAndChildDirectoriesLoadLazilyOnExpand() async throws {
        let stub = WorkspaceStub()
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/tree",
            treeJSON(entries: [
                dirJSON("docs", "docs"),
                fileJSON("readme.md", "readme.md", size: 120, previewType: "markdown"),
            ])
        )
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/tree?path=docs",
            treeJSON(path: "docs", entries: [
                fileJSON("guide.md", "docs/guide.md", size: 240, previewType: "markdown"),
            ])
        )
        let model = WorkspaceTreeModel(connection: makeConnection(stub), agentId: "demo")

        await model.load()

        #expect(model.rootState == .loaded([
            WorkspaceEntry(name: "docs", path: "docs", type: .directory, size: nil, previewType: nil),
            WorkspaceEntry(name: "readme.md", path: "readme.md", type: .file, size: 120, previewType: .markdown),
        ]))
        #expect(model.rows == [
            .entry(
                WorkspaceEntry(name: "docs", path: "docs", type: .directory, size: nil, previewType: nil),
                depth: 0
            ),
            .entry(
                WorkspaceEntry(name: "readme.md", path: "readme.md", type: .file, size: 120, previewType: .markdown),
                depth: 0
            ),
        ])
        #expect(stub.requests("GET", "/api/agents/demo/workspace/tree").count == 1)
        #expect(stub.requests("GET", "/api/agents/demo/workspace/tree?path=docs").isEmpty)
        let rootRequest = try #require(stub.requests("GET", "/api/agents/demo/workspace/tree").first)
        #expect(rootRequest.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")

        let docsEntry = WorkspaceEntry(
            name: "docs",
            path: "docs",
            type: .directory,
            size: nil,
            previewType: nil
        )
        await model.toggleDirectory(docsEntry)

        #expect(model.isExpanded("docs"))
        #expect(stub.requests("GET", "/api/agents/demo/workspace/tree?path=docs").count == 1)
        #expect(model.rows == [
            .entry(docsEntry, depth: 0),
            .entry(
                WorkspaceEntry(name: "guide.md", path: "docs/guide.md", type: .file, size: 240, previewType: .markdown),
                depth: 1
            ),
            .entry(
                WorkspaceEntry(name: "readme.md", path: "readme.md", type: .file, size: 120, previewType: .markdown),
                depth: 0
            ),
        ])

        await model.toggleDirectory(docsEntry)
        #expect(!model.isExpanded("docs"))
        #expect(model.rows.count == 2)

        await model.toggleDirectory(docsEntry)
        #expect(model.isExpanded("docs"))
        #expect(stub.requests("GET", "/api/agents/demo/workspace/tree?path=docs").count == 1)
    }

    @Test func emptyRootShowsEmptyWorkspaceState() async throws {
        let stub = WorkspaceStub()
        stub.setJSON("GET", "/api/agents/demo/workspace/tree", treeJSON(entries: []))
        let model = WorkspaceTreeModel(connection: makeConnection(stub), agentId: "demo")

        await model.load()

        #expect(model.rootState == .loaded([]))
        #expect(model.workspaceEmpty)
        #expect(model.rows.isEmpty)
    }

    @Test func rootFailureShowsErrorAndRetryRecovers() async throws {
        let stub = WorkspaceStub()
        stub.setSequence("GET", "/api/agents/demo/workspace/tree", [
            .json(#"{"error":{"code":"INTERNAL","message":"读取目录失败。","hint":"稍后再试。"}}"#, status: 500),
            .json(treeJSON(entries: [
                fileJSON("readme.md", "readme.md", size: 12, previewType: "markdown"),
            ])),
        ])
        let model = WorkspaceTreeModel(connection: makeConnection(stub), agentId: "demo")

        await model.load()
        #expect(model.rootState == .failed(LoadFailure(message: "读取目录失败。", hint: "稍后再试。")))
        #expect(model.rows.isEmpty)

        await model.load()
        #expect(model.rootState == .loaded([
            WorkspaceEntry(name: "readme.md", path: "readme.md", type: .file, size: 12, previewType: .markdown),
        ]))
        #expect(stub.requests("GET", "/api/agents/demo/workspace/tree").count == 2)
    }

    @Test func childDirectoryLoadingEmptyAndErrorRetryStates() async throws {
        let stub = WorkspaceStub()
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/tree",
            treeJSON(entries: [
                dirJSON("empty", "empty"),
                dirJSON("broken", "broken"),
                dirJSON("slow", "slow"),
            ])
        )
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/tree?path=empty",
            treeJSON(path: "empty", entries: [])
        )
        stub.setSequence("GET", "/api/agents/demo/workspace/tree?path=broken", [
            .json(#"{"error":{"code":"INTERNAL","message":"子目录读取失败。"}}"#, status: 500),
            .json(treeJSON(path: "broken", entries: [
                fileJSON("fixed.txt", "broken/fixed.txt", size: 4, previewType: "unsupported"),
            ])),
        ])
        stub.set("GET", "/api/agents/demo/workspace/tree?path=slow", .pending)
        let model = WorkspaceTreeModel(connection: makeConnection(stub), agentId: "demo")
        await model.load()

        await model.toggleDirectory(
            WorkspaceEntry(name: "empty", path: "empty", type: .directory, size: nil, previewType: nil)
        )
        #expect(model.rows.contains(.empty(path: "empty", depth: 1)))

        let brokenEntry = WorkspaceEntry(
            name: "broken",
            path: "broken",
            type: .directory,
            size: nil,
            previewType: nil
        )
        await model.toggleDirectory(brokenEntry)
        #expect(model.rows.contains(.failed(
            path: "broken",
            depth: 1,
            failure: LoadFailure(message: "子目录读取失败。")
        )))

        await model.retryDirectory(path: "broken")
        #expect(model.rows.contains(.entry(
            WorkspaceEntry(name: "fixed.txt", path: "broken/fixed.txt", type: .file, size: 4, previewType: .unsupported),
            depth: 1
        )))

        let slowTask = Task {
            await model.toggleDirectory(
                WorkspaceEntry(name: "slow", path: "slow", type: .directory, size: nil, previewType: nil)
            )
        }
        await stub.server.waitForRequestCount(5)
        #expect(model.rows.contains(.loading(path: "slow", depth: 1)))
        slowTask.cancel()
        await slowTask.value
    }

    @Test func refreshReloadsRootAndExpandedDirectoriesAndClearsCollapsedCache() async throws {
        let stub = WorkspaceStub()
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/tree",
            treeJSON(entries: [
                dirJSON("docs", "docs"),
                dirJSON("other", "other"),
                fileJSON("old.txt", "old.txt", size: 3, previewType: "unsupported"),
            ])
        )
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/tree?path=docs",
            treeJSON(path: "docs", entries: [
                fileJSON("guide.md", "docs/guide.md", size: 10, previewType: "markdown"),
            ])
        )
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/tree?path=other",
            treeJSON(path: "other", entries: [
                fileJSON("a.txt", "other/a.txt", size: 2, previewType: "unsupported"),
            ])
        )
        let model = WorkspaceTreeModel(connection: makeConnection(stub), agentId: "demo")
        await model.load()
        let docs = WorkspaceEntry(name: "docs", path: "docs", type: .directory, size: nil, previewType: nil)
        let other = WorkspaceEntry(name: "other", path: "other", type: .directory, size: nil, previewType: nil)
        await model.toggleDirectory(docs)
        await model.toggleDirectory(other)
        await model.toggleDirectory(other)
        #expect(!model.isExpanded("other"))

        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/tree",
            treeJSON(entries: [
                dirJSON("docs", "docs"),
                dirJSON("other", "other"),
                fileJSON("new.txt", "new.txt", size: 6, previewType: "unsupported"),
            ])
        )
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/tree?path=docs",
            treeJSON(path: "docs", entries: [
                fileJSON("guide.md", "docs/guide.md", size: 10, previewType: "markdown"),
                fileJSON("fresh.md", "docs/fresh.md", size: 20, previewType: "markdown"),
            ])
        )

        await model.refresh()

        #expect(!model.isRefreshing)
        #expect(stub.requests("GET", "/api/agents/demo/workspace/tree").count == 2)
        #expect(stub.requests("GET", "/api/agents/demo/workspace/tree?path=docs").count == 2)
        #expect(stub.requests("GET", "/api/agents/demo/workspace/tree?path=other").count == 1)
        #expect(model.rows.contains(.entry(
            WorkspaceEntry(name: "new.txt", path: "new.txt", type: .file, size: 6, previewType: .unsupported),
            depth: 0
        )))
        #expect(model.rows.contains(.entry(
            WorkspaceEntry(name: "fresh.md", path: "docs/fresh.md", type: .file, size: 20, previewType: .markdown),
            depth: 1
        )))

        await model.toggleDirectory(other)
        #expect(stub.requests("GET", "/api/agents/demo/workspace/tree?path=other").count == 2)
    }

    @Test func workspacePathsPercentEncodeAgentIdAndDirectoryPath() async throws {
        let stub = WorkspaceStub()
        let agentId = "demo agent/1"
        stub.setJSON(
            "GET",
            "/api/agents/demo%20agent%2F1/workspace/tree",
            treeJSON(entries: [
                dirJSON("指南 & notes", "docs/指南 & notes"),
            ])
        )
        stub.setJSON(
            "GET",
            "/api/agents/demo%20agent%2F1/workspace/tree?path=docs%2F%E6%8C%87%E5%8D%97%20%26%20notes",
            treeJSON(path: "docs/指南 & notes", entries: [])
        )
        let model = WorkspaceTreeModel(connection: makeConnection(stub), agentId: agentId)

        await model.load()
        #expect(stub.requests("GET", "/api/agents/demo%20agent%2F1/workspace/tree").count == 1)

        await model.toggleDirectory(
            WorkspaceEntry(name: "指南 & notes", path: "docs/指南 & notes", type: .directory, size: nil, previewType: nil)
        )
        #expect(
            stub.requests(
                "GET",
                "/api/agents/demo%20agent%2F1/workspace/tree?path=docs%2F%E6%8C%87%E5%8D%97%20%26%20notes"
            ).count == 1
        )
    }

    // MARK: - Navigation entries

    @Test func detailAndChatEntriesOpenFilesAndFilePreviewRoutes() async throws {
        let stub = WorkspaceStub()
        let app = makeApp(stub)
        let home = try #require(app.home)

        home.selectedTab = .agents
        home.agentsPath = [.detail(agentId: "demo", agentName: "演示 Agent")]
        home.openAgentFiles(agentId: "demo", agentName: "演示 Agent")
        #expect(home.agentsPath == [
            .detail(agentId: "demo", agentName: "演示 Agent"),
            .files(agentId: "demo", agentName: "演示 Agent"),
        ])

        home.openWorkspaceFile(agentId: "demo", agentName: "演示 Agent", path: "docs/guide.md")
        #expect(home.agentsPath.last == .file(
            agentId: "demo",
            agentName: "演示 Agent",
            path: "docs/guide.md"
        ))

        home.selectedTab = .sessions
        home.sessionsPath = [.chat(agentId: "demo", agentName: "演示 Agent", sessionId: "s1")]
        home.openSessionFiles(agentId: "demo", agentName: "演示 Agent")
        #expect(home.selectedTab == .sessions)
        #expect(home.sessionsPath == [
            .chat(agentId: "demo", agentName: "演示 Agent", sessionId: "s1"),
            .files(agentId: "demo", agentName: "演示 Agent"),
        ])
        #expect(home.agentsPath.count == 3)

        home.openWorkspaceFile(agentId: "demo", agentName: "演示 Agent", path: "docs/guide.md")
        #expect(home.sessionsPath.last == .file(
            agentId: "demo",
            agentName: "演示 Agent",
            path: "docs/guide.md"
        ))

        home.selectedTab = .sessions
        home.sessionsPath = [
            .chat(agentId: "demo", agentName: "演示 Agent", sessionId: "s1"),
            .detail(agentId: "demo", agentName: "演示 Agent"),
        ]
        home.openAgentFiles(agentId: "demo", agentName: "演示 Agent")
        #expect(home.selectedTab == .sessions)
        #expect(home.sessionsPath.last == .files(
            agentId: "demo",
            agentName: "演示 Agent"
        ))
        #expect(home.agentsPath.count == 3)
    }

    // MARK: - File metadata and image preview

    private func metadataJSON(
        path: String,
        name: String,
        size: Int = 128,
        previewType: String = "image",
        status: String = "ready",
        previewUrl: String? = nil,
        limitBytes: Int? = nil,
        content: String? = nil
    ) -> String {
        var fields = [
            "\"path\":\"\(path)\"",
            "\"name\":\"\(name)\"",
            "\"size\":\(size)",
            "\"previewType\":\"\(previewType)\"",
            "\"status\":\"\(status)\"",
        ]
        if let previewUrl {
            fields.append("\"previewUrl\":\"\(previewUrl)\"")
        }
        if let limitBytes {
            fields.append("\"limitBytes\":\(limitBytes)")
        }
        if let content {
            let encoded = (try? JSONEncoder().encode(content))
                .map { String(decoding: $0, as: UTF8.self) } ?? "\"\""
            fields.append("\"content\":\(encoded)")
        }
        return "{\(fields.joined(separator: ","))}"
    }

    private func ticketOutcome(
        ticket: String = "preview-ticket-value",
        agentId: String = "demo",
        expiresAt: String = "2099-01-01T00:00:00.000Z"
    ) -> StubOutcome {
        .response(
            status: 200,
            headers: [
                "Content-Type": "application/json",
                "Set-Cookie": "lime_preview=\(ticket); Path=/api/agents/\(agentId)/workspace/preview/; HttpOnly; SameSite=Strict; Max-Age=1800",
            ],
            body: Data("{\"expiresAt\":\"\(expiresAt)\"}".utf8)
        )
    }

    @Test func fileMetadataFailureAndRetryUsesPercentEncodedPath() async throws {
        let stub = WorkspaceStub()
        let agentId = "demo agent/1"
        let path = "docs/图 1.png"
        let encoded = "/api/agents/demo%20agent%2F1/workspace/file?path=docs%2F%E5%9B%BE%201.png"
        stub.setSequence("GET", encoded, [
            .json(#"{"error":{"code":"WORKSPACE_FILE_NOT_FOUND","message":"文件不存在。","hint":"刷新目录树后重试。"}}"#, status: 404),
            .json(metadataJSON(
                path: path,
                name: "图 1.png",
                size: 256,
                previewType: "image",
                status: "ready",
                previewUrl: "/api/agents/demo%20agent%2F1/workspace/preview/docs/%E5%9B%BE%201.png"
            )),
        ])
        stub.set(
            "POST",
            "/api/agents/demo%20agent%2F1/workspace/preview-ticket",
            ticketOutcome(agentId: "demo%20agent%2F1")
        )
        stub.set(
            "GET",
            "/api/agents/demo%20agent%2F1/workspace/preview/docs/%E5%9B%BE%201.png",
            .response(status: 200, headers: ["Content-Type": "image/png"], body: Data([0x89, 0x50, 0x4E, 0x47]))
        )
        let model = WorkspaceFileModel(
            connection: makeConnection(stub),
            agentId: agentId,
            path: path
        )

        await model.load()
        #expect(model.state == .failed(LoadFailure(
            message: "文件不存在。",
            hint: "刷新目录树后重试。"
        )))
        #expect(model.imageState == .idle)
        #expect(stub.requests("POST", "/api/agents/demo%20agent%2F1/workspace/preview-ticket").isEmpty)

        await model.load()
        guard case .loaded(let metadata) = model.state else {
            Issue.record("重试后应加载文件元数据")
            return
        }
        #expect(metadata.path == path)
        #expect(metadata.name == "图 1.png")
        #expect(metadata.previewType == .image)
        #expect(metadata.status == .ready)
        #expect(model.imageState == .loaded(Data([0x89, 0x50, 0x4E, 0x47])))
        #expect(stub.requests("GET", encoded).count == 2)
    }

    @Test func unsupportedAndTooLargeFilesSkipTicketAndPreviewRequests() async throws {
        let stub = WorkspaceStub()
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=archive.zip",
            metadataJSON(
                path: "archive.zip",
                name: "archive.zip",
                size: 2048,
                previewType: "unsupported",
                status: "unsupported"
            )
        )
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=notes.bin",
            metadataJSON(
                path: "notes.bin",
                name: "notes.bin",
                size: 64,
                previewType: "unsupported",
                status: "ready"
            )
        )
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=big.png",
            metadataJSON(
                path: "big.png",
                name: "big.png",
                size: 20_000_000,
                previewType: "image",
                status: "too_large",
                limitBytes: 10_485_760
            )
        )
        let unsupported = WorkspaceFileModel(
            connection: makeConnection(stub),
            agentId: "demo",
            path: "archive.zip"
        )
        await unsupported.load()
        guard case .loaded(let unsupportedMetadata) = unsupported.state else {
            Issue.record("应加载不支持预览的文件元数据")
            return
        }
        #expect(unsupportedMetadata.isUnsupported)
        #expect(unsupportedMetadata.isTooLarge == false)
        #expect(unsupported.imageState == .idle)

        let readyUnsupported = WorkspaceFileModel(
            connection: makeConnection(stub),
            agentId: "demo",
            path: "notes.bin"
        )
        await readyUnsupported.load()
        guard case .loaded(let readyUnsupportedMetadata) = readyUnsupported.state else {
            Issue.record("应加载 previewType=unsupported 的文件元数据")
            return
        }
        #expect(readyUnsupportedMetadata.isUnsupported)
        #expect(readyUnsupported.imageState == .idle)

        let tooLarge = WorkspaceFileModel(
            connection: makeConnection(stub),
            agentId: "demo",
            path: "big.png"
        )
        await tooLarge.load()
        guard case .loaded(let tooLargeMetadata) = tooLarge.state else {
            Issue.record("应加载文件过大元数据")
            return
        }
        #expect(tooLargeMetadata.isTooLarge)
        #expect(tooLargeMetadata.limitBytes == 10_485_760)
        #expect(tooLarge.imageState == .idle)
        let previewRequests = stub.server.requests.filter { $0.url?.path.contains("preview") == true }
        #expect(previewRequests.isEmpty)
        #expect(stub.server.requests.filter { $0.httpMethod == "POST" }.isEmpty)
    }

    @Test func readyImageRequestsTicketStoresScopedCookieAndLoadsImageWithCookie() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let previewUrl = "/api/agents/demo/workspace/preview/images/logo.png"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=images%2Flogo.png",
            metadataJSON(
                path: "images/logo.png",
                name: "logo.png",
                size: 123,
                previewType: "image",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.set(
            "POST",
            "/api/agents/demo/workspace/preview-ticket",
            ticketOutcome(ticket: "ticket-123")
        )
        let imageBytes = Data([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A])
        stub.set(
            "GET",
            previewUrl,
            .response(status: 200, headers: ["Content-Type": "image/png"], body: imageBytes)
        )
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "images/logo.png"
        )

        await model.load()

        guard case .loaded(let metadata) = model.state else {
            Issue.record("应加载图片元数据")
            return
        }
        #expect(metadata.previewUrl == previewUrl)
        #expect(model.imageState == .loaded(imageBytes))
        #expect(!model.isSVGImage)

        let ticketRequests = stub.requests("POST", "/api/agents/demo/workspace/preview-ticket")
        let ticketRequest = try #require(ticketRequests.first)
        #expect(ticketRequests.count == 1)
        #expect(ticketRequest.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")

        let cookies = (session.configuration.httpCookieStorage?.cookies ?? []).filter {
            $0.name == "lime_preview"
        }
        let cookie = try #require(cookies.first)
        #expect(cookies.count == 1)
        #expect(cookie.value == "ticket-123")
        #expect(cookie.domain == "192.168.1.20")
        #expect(cookie.path == "/api/agents/demo/workspace/preview/")
        #expect(cookie.isHTTPOnly)
        let expiresDate = try #require(cookie.expiresDate)
        #expect(expiresDate > Date())
        #expect(abs(expiresDate.timeIntervalSinceNow - 1800) < 60)
        #expect(String(describing: cookie.sameSitePolicy).lowercased().contains("strict"))

        let storage = try #require(session.configuration.httpCookieStorage)
        let previewURL = try #require(URL(string: "\(baseAddress)\(previewUrl)"))
        let otherAgentURL = try #require(URL(string: "\(baseAddress)/api/agents/other/workspace/preview/logo.png"))
        #expect(storage.cookies(for: previewURL)?.contains { $0.name == "lime_preview" } == true)
        #expect(storage.cookies(for: otherAgentURL)?.contains { $0.name == "lime_preview" } == false)

        let imageRequests = stub.requests("GET", previewUrl)
        let imageRequest = try #require(imageRequests.first)
        #expect(imageRequests.count == 1)
        #expect(imageRequest.url?.absoluteString == "\(baseAddress)\(previewUrl)")
        #expect(imageRequest.url?.absoluteString.contains("secret-token") == false)
        #expect(imageRequest.url?.query == nil)
        #expect(imageRequest.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=ticket-123") == true)
        #expect(imageRequest.value(forHTTPHeaderField: "Authorization") == nil)
    }

    @Test func readyImageSupportsAllowedFormatsAndSVGMarker() async throws {
        let formats = ["png", "jpg", "jpeg", "gif", "webp", "svg", "bmp"]
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        stub.set("POST", "/api/agents/demo/workspace/preview-ticket", ticketOutcome(ticket: "t"))
        for format in formats {
            let path = "images/pic.\(format)"
            let previewUrl = "/api/agents/demo/workspace/preview/\(path)"
            let payload = format == "svg"
                ? Data("<svg xmlns=\"http://www.w3.org/2000/svg\"><rect width=\"1\" height=\"1\"/></svg>".utf8)
                : Data("payload-\(format)".utf8)
            stub.setJSON(
                "GET",
                "/api/agents/demo/workspace/file?path=images%2Fpic.\(format)",
                metadataJSON(
                    path: path,
                    name: "pic.\(format)",
                    size: payload.count,
                    previewType: "image",
                    status: "ready",
                    previewUrl: previewUrl
                )
            )
            stub.set(
                "GET",
                previewUrl,
                .response(
                    status: 200,
                    headers: ["Content-Type": "image/\(format)"],
                    body: payload
                )
            )
            let model = WorkspaceFileModel(
                connection: makeConnection(stub, session: session),
                agentId: "demo",
                path: path
            )
            await model.load()
            #expect(model.imageState == .loaded(payload))
            #expect(model.isSVGImage == (format == "svg"))
            let request = try #require(stub.requests("GET", previewUrl).first)
            #expect(request.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=t") == true)
        }
    }

    @Test func ticketFailureShowsImageErrorAndRetryReissuesTicket() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let previewUrl = "/api/agents/demo/workspace/preview/a.png"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=a.png",
            metadataJSON(
                path: "a.png",
                name: "a.png",
                size: 8,
                previewType: "image",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.setSequence("POST", "/api/agents/demo/workspace/preview-ticket", [
            .json(#"{"error":{"code":"INTERNAL","message":"票据签发失败。","hint":"稍后重试。"}}"#, status: 500),
            ticketOutcome(ticket: "fresh-ticket"),
        ])
        stub.set(
            "GET",
            previewUrl,
            .response(status: 200, headers: ["Content-Type": "image/png"], body: Data([1, 2, 3]))
        )
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "a.png"
        )

        await model.load()
        #expect(model.imageState == .failed(LoadFailure(
            message: "票据签发失败。",
            hint: "稍后重试。"
        )))
        #expect(stub.requests("GET", previewUrl).isEmpty)

        await model.retryImage()
        #expect(model.imageState == .loaded(Data([1, 2, 3])))
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 2)
        #expect(stub.requests("GET", previewUrl).count == 1)
        let request = try #require(stub.requests("GET", previewUrl).first)
        #expect(request.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=fresh-ticket") == true)
    }

    @Test func imageFailureShowsErrorAndRetryKeepsCachedTicket() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let previewUrl = "/api/agents/demo/workspace/preview/b.png"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=b.png",
            metadataJSON(
                path: "b.png",
                name: "b.png",
                size: 8,
                previewType: "image",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.set("POST", "/api/agents/demo/workspace/preview-ticket", ticketOutcome(ticket: "cached-ticket"))
        stub.setSequence("GET", previewUrl, [
            .failure(URLError(.cannotConnectToHost)),
            .response(status: 200, headers: ["Content-Type": "image/png"], body: Data([4, 5, 6])),
        ])
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "b.png"
        )

        await model.load()
        #expect(model.imageState == .failed(LoadFailure(message: "无法连接服务器，请确认 lime serve 正在运行。")))
        guard case .loaded = model.state else {
            Issue.record("图片加载失败时仍应保留文件元数据")
            return
        }

        await model.retryImage()
        #expect(model.imageState == .loaded(Data([4, 5, 6])))
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 1)
        let imageRequests = stub.requests("GET", previewUrl)
        #expect(imageRequests.count == 2)
        #expect(imageRequests.allSatisfy {
            $0.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=cached-ticket") == true
        })
    }

    @Test func imageExpiredTicketRenewsOnceAndRetriesAutomatically() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let previewUrl = "/api/agents/demo/workspace/preview/c.png"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=c.png",
            metadataJSON(
                path: "c.png",
                name: "c.png",
                size: 8,
                previewType: "image",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.setSequence("POST", "/api/agents/demo/workspace/preview-ticket", [
            ticketOutcome(ticket: "stale-ticket"),
            ticketOutcome(ticket: "fresh-ticket"),
        ])
        stub.setSequence("GET", previewUrl, [
            .json(#"{"error":{"code":"PREVIEW_TICKET_INVALID","message":"预览票据无效或已过期。","hint":"刷新文件预览页后重试。"}}"#, status: 401),
            .response(status: 200, headers: ["Content-Type": "image/png"], body: Data([7, 8, 9])),
        ])
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "c.png"
        )

        await model.load()

        #expect(model.imageState == .loaded(Data([7, 8, 9])))
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 2)
        let imageRequests = stub.requests("GET", previewUrl)
        #expect(imageRequests.count == 2)
        let firstImage = try #require(imageRequests.first)
        #expect(firstImage.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=stale-ticket") == true)
        let retriedImage = try #require(imageRequests.last)
        #expect(retriedImage.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=fresh-ticket") == true)
    }

    @Test func imageSecondTicketRejectionShowsErrorAndManualRetryRecovers() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let previewUrl = "/api/agents/demo/workspace/preview/c.png"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=c.png",
            metadataJSON(
                path: "c.png",
                name: "c.png",
                size: 8,
                previewType: "image",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.setSequence("POST", "/api/agents/demo/workspace/preview-ticket", [
            ticketOutcome(ticket: "stale-ticket"),
            ticketOutcome(ticket: "fresh-ticket"),
            ticketOutcome(ticket: "manual-ticket"),
        ])
        let invalidTicket = StubOutcome.json(
            #"{"error":{"code":"PREVIEW_TICKET_INVALID","message":"预览票据无效或已过期。","hint":"刷新文件预览页后重试。"}}"#,
            status: 401
        )
        stub.setSequence("GET", previewUrl, [
            invalidTicket,
            invalidTicket,
            .response(status: 200, headers: ["Content-Type": "image/png"], body: Data([1, 2, 3])),
        ])
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "c.png"
        )

        await model.load()

        #expect(model.imageState == .failed(LoadFailure(
            message: "预览票据无效或已过期。",
            hint: "刷新文件预览页后重试。"
        )))
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 2)
        #expect(stub.requests("GET", previewUrl).count == 2)

        await model.retryImage()

        #expect(model.imageState == .loaded(Data([1, 2, 3])))
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 3)
        let imageRequests = stub.requests("GET", previewUrl)
        #expect(imageRequests.count == 3)
        let retried = try #require(imageRequests.last)
        #expect(retried.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=manual-ticket") == true)
    }

    @Test func imagePayloadDecodesRasterAndSVGAndRejectsInvalidData() throws {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let renderer = UIGraphicsImageRenderer(size: CGSize(width: 2, height: 1), format: format)
        let png = renderer.pngData { context in
            UIColor.red.setFill()
            context.cgContext.fill(CGRect(x: 0, y: 0, width: 2, height: 1))
        }
        let raster = WorkspaceImagePayload.decode(data: png, isSVG: false)
        guard case .raster(let image) = raster else {
            Issue.record("应解码 PNG 图片")
            return
        }
        #expect(image.size == CGSize(width: 2, height: 1))

        let svgData = Data("<svg xmlns=\"http://www.w3.org/2000/svg\"/>".utf8)
        let svg = WorkspaceImagePayload.decode(data: svgData, isSVG: true)
        guard case .svg(let decodedSVG) = svg else {
            Issue.record("应识别 SVG 数据")
            return
        }
        #expect(decodedSVG == svgData)

        let invalidRaster = WorkspaceImagePayload.decode(data: Data("not-image".utf8), isSVG: false)
        if invalidRaster != nil {
            Issue.record("无效图片数据不应解码成功")
        }
        let emptySVG = WorkspaceImagePayload.decode(data: Data(), isSVG: true)
        if emptySVG != nil {
            Issue.record("空 SVG 数据不应解码成功")
        }
    }

    // MARK: - Markdown file preview

    @Test func imagePathForbiddenErrorDoesNotRenewTicket() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let previewUrl = "/api/agents/demo/workspace/preview/c.png"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=c.png",
            metadataJSON(
                path: "c.png",
                name: "c.png",
                size: 8,
                previewType: "image",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.set(
            "POST",
            "/api/agents/demo/workspace/preview-ticket",
            ticketOutcome(ticket: "initial-ticket")
        )
        stub.set(
            "GET",
            previewUrl,
            .json(
                #"{"error":{"code":"WORKSPACE_PATH_FORBIDDEN","message":"路径超出 workspace 目录范围。","hint":"只能访问当前 Agent 的 workspace 目录内的路径。"}}"#,
                status: 403
            )
        )
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "c.png"
        )

        await model.load()

        #expect(model.imageState == .failed(LoadFailure(
            message: "路径超出 workspace 目录范围。",
            hint: "只能访问当前 Agent 的 workspace 目录内的路径。"
        )))
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 1)
        #expect(stub.requests("GET", previewUrl).count == 1)
    }

    @Test func markdownFileLoadsContentAndRelativeImagesThroughTicketCookie() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let path = "docs/guide.md"
        let content = """
        # 指南

        ![截图](images/图%201.png)

        ![第二张](./images/b.png)

        <script>alert(1)</script>

        [其它文档](../README.md)
        """
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fguide.md",
            metadataJSON(
                path: path,
                name: "guide.md",
                size: 1024,
                previewType: "markdown",
                status: "ready",
                content: content
            )
        )
        stub.set(
            "POST",
            "/api/agents/demo/workspace/preview-ticket",
            ticketOutcome(ticket: "markdown-ticket")
        )
        let firstImageUrl = "/api/agents/demo/workspace/preview/docs/images/%E5%9B%BE%201.png"
        let secondImageUrl = "/api/agents/demo/workspace/preview/docs/images/b.png"
        let firstImage = Data([0x89, 0x50, 0x4E, 0x47])
        let secondImage = Data([0xFF, 0xD8, 0xFF])
        stub.set(
            "GET",
            firstImageUrl,
            .response(status: 200, headers: ["Content-Type": "image/png"], body: firstImage)
        )
        stub.set(
            "GET",
            secondImageUrl,
            .response(status: 200, headers: ["Content-Type": "image/jpeg"], body: secondImage)
        )
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: path
        )

        await model.load()

        guard case .loaded(let metadata) = model.state else {
            Issue.record("应加载 Markdown 文件元数据")
            return
        }
        #expect(metadata.isReadyMarkdown)
        #expect(metadata.content == content)
        #expect(model.markdownImageStates["docs/images/图 1.png"] == .loaded(firstImage))
        #expect(model.markdownImageStates["docs/images/b.png"] == .loaded(secondImage))
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 1)

        let firstRequests = stub.requests("GET", firstImageUrl)
        let firstRequest = try #require(firstRequests.first)
        #expect(firstRequests.count == 1)
        #expect(firstRequest.url?.absoluteString == "\(baseAddress)\(firstImageUrl)")
        #expect(firstRequest.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=markdown-ticket") == true)
        #expect(firstRequest.value(forHTTPHeaderField: "Authorization") == nil)

        let secondRequests = stub.requests("GET", secondImageUrl)
        let secondRequest = try #require(secondRequests.first)
        #expect(secondRequests.count == 1)
        #expect(secondRequest.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=markdown-ticket") == true)
    }

    @Test func markdownFileFailureAndMissingContentRetry() async throws {
        let stub = WorkspaceStub()
        let path = "docs/guide.md"
        let encoded = "/api/agents/demo/workspace/file?path=docs%2Fguide.md"
        stub.setSequence("GET", encoded, [
            .json(#"{"error":{"code":"INTERNAL","message":"读取文件失败。","hint":"稍后再试。"}}"#, status: 500),
            .json(metadataJSON(
                path: path,
                name: "guide.md",
                size: 512,
                previewType: "markdown",
                status: "ready"
            )),
            .json(metadataJSON(
                path: path,
                name: "guide.md",
                size: 512,
                previewType: "markdown",
                status: "ready",
                content: "# 恢复后的内容"
            )),
        ])
        let model = WorkspaceFileModel(connection: makeConnection(stub), agentId: "demo", path: path)

        await model.load()
        #expect(model.state == .failed(LoadFailure(
            message: "读取文件失败。",
            hint: "稍后再试。"
        )))

        await model.load()
        #expect(model.state == .failed(LoadFailure(.invalidResponse)))

        await model.load()
        guard case .loaded(let metadata) = model.state else {
            Issue.record("重试后应加载 Markdown 内容")
            return
        }
        #expect(metadata.content == "# 恢复后的内容")
        #expect(stub.requests("GET", encoded).count == 3)
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").isEmpty)
    }

    @Test func markdownImageTicketFailureAndRetryReissuesTicket() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let previewUrl = "/api/agents/demo/workspace/preview/docs/images/a.png"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fguide.md",
            metadataJSON(
                path: "docs/guide.md",
                name: "guide.md",
                size: 256,
                previewType: "markdown",
                status: "ready",
                content: "![图](images/a.png)"
            )
        )
        stub.setSequence("POST", "/api/agents/demo/workspace/preview-ticket", [
            .json(#"{"error":{"code":"INTERNAL","message":"票据签发失败。","hint":"稍后重试。"}}"#, status: 500),
            ticketOutcome(ticket: "fresh-ticket"),
        ])
        stub.set(
            "GET",
            previewUrl,
            .response(status: 200, headers: ["Content-Type": "image/png"], body: Data([1, 2, 3]))
        )
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "docs/guide.md"
        )

        await model.load()
        guard case .loaded = model.state else {
            Issue.record("图片票据失败时仍应保留 Markdown 文档")
            return
        }
        #expect(model.markdownImageStates["docs/images/a.png"] == .failed(LoadFailure(
            message: "票据签发失败。",
            hint: "稍后重试。"
        )))
        #expect(stub.requests("GET", previewUrl).isEmpty)

        await model.retryMarkdownImage(path: "docs/images/a.png")
        #expect(model.markdownImageStates["docs/images/a.png"] == .loaded(Data([1, 2, 3])))
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 2)
        let imageRequests = stub.requests("GET", previewUrl)
        #expect(imageRequests.count == 1)
        let request = try #require(imageRequests.first)
        #expect(request.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=fresh-ticket") == true)
    }

    @Test func markdownImageFailureIsolatedAndRetryKeepsCachedTicket() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let goodUrl = "/api/agents/demo/workspace/preview/docs/images/a.png"
        let failingUrl = "/api/agents/demo/workspace/preview/docs/images/b.png"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fguide.md",
            metadataJSON(
                path: "docs/guide.md",
                name: "guide.md",
                size: 256,
                previewType: "markdown",
                status: "ready",
                content: "![a](images/a.png)\n\n![b](images/b.png)"
            )
        )
        stub.set("POST", "/api/agents/demo/workspace/preview-ticket", ticketOutcome(ticket: "cached-ticket"))
        stub.set(
            "GET",
            goodUrl,
            .response(status: 200, headers: ["Content-Type": "image/png"], body: Data([4, 5]))
        )
        stub.setSequence("GET", failingUrl, [
            .failure(URLError(.cannotConnectToHost)),
            .response(status: 200, headers: ["Content-Type": "image/png"], body: Data([6, 7])),
        ])
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "docs/guide.md"
        )

        await model.load()
        #expect(model.markdownImageStates["docs/images/a.png"] == .loaded(Data([4, 5])))
        #expect(model.markdownImageStates["docs/images/b.png"] == .failed(LoadFailure(
            message: "无法连接服务器，请确认 lime serve 正在运行。"
        )))

        await model.retryMarkdownImage(path: "docs/images/b.png")
        #expect(model.markdownImageStates["docs/images/a.png"] == .loaded(Data([4, 5])))
        #expect(model.markdownImageStates["docs/images/b.png"] == .loaded(Data([6, 7])))
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 1)
        let requests = stub.requests("GET", failingUrl)
        #expect(requests.count == 2)
        #expect(requests.allSatisfy {
            $0.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=cached-ticket") == true
        })
    }

    @Test func markdownImageExpiredTicketRenewsAndRetriesAutomatically() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let previewUrl = "/api/agents/demo/workspace/preview/docs/images/c.png"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fguide.md",
            metadataJSON(
                path: "docs/guide.md",
                name: "guide.md",
                size: 256,
                previewType: "markdown",
                status: "ready",
                content: "![c](images/c.png)"
            )
        )
        stub.setSequence("POST", "/api/agents/demo/workspace/preview-ticket", [
            ticketOutcome(ticket: "stale-ticket"),
            ticketOutcome(ticket: "fresh-ticket"),
        ])
        stub.setSequence("GET", previewUrl, [
            .json(#"{"error":{"code":"PREVIEW_TICKET_INVALID","message":"预览票据无效或已过期。","hint":"刷新文件预览页后重试。"}}"#, status: 401),
            .response(status: 200, headers: ["Content-Type": "image/png"], body: Data([8, 9])),
        ])
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "docs/guide.md"
        )

        await model.load()

        #expect(model.markdownImageStates["docs/images/c.png"] == .loaded(Data([8, 9])))
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 2)
        let imageRequests = stub.requests("GET", previewUrl)
        #expect(imageRequests.count == 2)
        let retried = try #require(imageRequests.last)
        #expect(retried.value(forHTTPHeaderField: "Cookie")?.contains("lime_preview=fresh-ticket") == true)
    }

    @Test func relativeMarkdownLinkResolvesToWorkspaceFilePreviewRoute() throws {
        let url = try #require(WorkspaceMarkdownNavigation.url(
            baseFilePath: "docs/guide.md",
            destination: "notes/%E6%8C%87%E5%8D%97.md#part"
        ))
        guard case .openFile(let path) = WorkspaceMarkdownNavigation.action(for: url) else {
            Issue.record("应解析为 workspace 文件链接")
            return
        }
        #expect(path == "docs/notes/指南.md")

        let app = makeApp(WorkspaceStub())
        let home = try #require(app.home)
        home.selectedTab = .agents
        home.agentsPath = [.detail(agentId: "demo", agentName: "演示 Agent")]
        home.openWorkspaceFile(agentId: "demo", agentName: "演示 Agent", path: path)
        #expect(home.agentsPath.last == .file(
            agentId: "demo",
            agentName: "演示 Agent",
            path: "docs/notes/指南.md"
        ))
    }

    @Test func markdownFileShowsLoadingStateUntilMetadataArrives() async throws {
        let stub = WorkspaceStub()
        stub.set("GET", "/api/agents/demo/workspace/file?path=docs%2Fguide.md", .pending)
        let model = WorkspaceFileModel(
            connection: makeConnection(stub),
            agentId: "demo",
            path: "docs/guide.md"
        )

        #expect(model.state == .loading)
        let task = Task { await model.load() }
        await stub.server.waitForRequestCount(1)
        #expect(model.state == .loading)
        task.cancel()
        await task.value
    }

    @Test func markdownImageShowsLoadingStateWhileFetching() async throws {
        let stub = WorkspaceStub()
        let previewUrl = "/api/agents/demo/workspace/preview/docs/images/a.png"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fguide.md",
            metadataJSON(
                path: "docs/guide.md",
                name: "guide.md",
                size: 256,
                previewType: "markdown",
                status: "ready",
                content: "![a](images/a.png)"
            )
        )
        stub.set("POST", "/api/agents/demo/workspace/preview-ticket", ticketOutcome(ticket: "ticket"))
        stub.set("GET", previewUrl, .pending)
        let model = WorkspaceFileModel(
            connection: makeConnection(stub),
            agentId: "demo",
            path: "docs/guide.md"
        )

        let task = Task { await model.load() }
        await stub.server.waitForRequestCount(3)
        guard case .loaded = model.state else {
            Issue.record("图片加载中应已展示 Markdown 文档")
            task.cancel()
            await task.value
            return
        }
        #expect(model.markdownImageStates["docs/images/a.png"] == .loading)
        #expect(model.markdownImageState(for: WorkspaceMarkdownImage(
            path: "docs/images/a.png",
            previewUrl: previewUrl
        )) == .loading)
        task.cancel()
        await task.value
    }

    // MARK: - HTML file preview and ticket renewal

    @Test func htmlFileLoadsTicketInjectsScopedCookieAndRequestsPreviewURL() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let cookieStore = FakeHTMLCookieStore()
        let previewUrl = "/api/agents/demo/workspace/preview/docs/page.html"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fpage.html",
            metadataJSON(
                path: "docs/page.html",
                name: "page.html",
                size: 2048,
                previewType: "html",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.set(
            "POST",
            "/api/agents/demo/workspace/preview-ticket",
            ticketOutcome(ticket: "html-ticket")
        )
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "docs/page.html",
            htmlCookieStore: cookieStore
        )

        await model.load()

        guard case .loaded(let metadata) = model.state else {
            Issue.record("应加载 HTML 文件元数据")
            return
        }
        #expect(metadata.isReadyHTML)
        #expect(metadata.previewType == .html)
        #expect(model.htmlState == .loading)
        let request = try #require(model.htmlLoadRequest)
        #expect(request.url.absoluteString == "\(baseAddress)\(previewUrl)")
        #expect(request.url.absoluteString.contains("secret-token") == false)
        #expect(request.url.query == nil)

        let ticketRequests = stub.requests(
            "POST",
            "/api/agents/demo/workspace/preview-ticket"
        )
        #expect(ticketRequests.count == 1)
        #expect(ticketRequests.first?.value(forHTTPHeaderField: "Authorization") == "Bearer secret-token")

        let cookie = try #require(cookieStore.cookies.first)
        #expect(cookieStore.cookies.count == 1)
        #expect(cookie.name == "lime_preview")
        #expect(cookie.value == "html-ticket")
        #expect(cookie.domain == "192.168.1.20")
        #expect(cookie.path == "/api/agents/demo/workspace/preview/")
        #expect(cookie.isHTTPOnly)
        let expires = try #require(cookie.expiresDate)
        #expect(expires > Date())
        #expect(String(describing: cookie.sameSitePolicy).lowercased().contains("strict"))
        #expect(stub.requests("GET", previewUrl).isEmpty)
    }

    @Test func htmlShowsLoadingStateWhileWaitingForTicket() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let cookieStore = FakeHTMLCookieStore()
        let previewUrl = "/api/agents/demo/workspace/preview/docs/page.html"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fpage.html",
            metadataJSON(
                path: "docs/page.html",
                name: "page.html",
                size: 2048,
                previewType: "html",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.set("POST", "/api/agents/demo/workspace/preview-ticket", .pending)
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "docs/page.html",
            htmlCookieStore: cookieStore
        )

        let task = Task { await model.load() }
        await stub.server.waitForRequestCount(2)

        guard case .loaded = model.state else {
            Issue.record("票据加载中应已展示 HTML 文件元数据")
            task.cancel()
            await task.value
            return
        }
        #expect(model.htmlState == .loading)
        #expect(model.htmlLoadRequest == nil)
        #expect(cookieStore.cookies.isEmpty)
        task.cancel()
        await task.value
    }

    @Test func htmlReadyWithoutPreviewURLFailsWithoutTicketRequest() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let cookieStore = FakeHTMLCookieStore()
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fpage.html",
            metadataJSON(
                path: "docs/page.html",
                name: "page.html",
                size: 2048,
                previewType: "html",
                status: "ready"
            )
        )
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: "docs/page.html",
            htmlCookieStore: cookieStore
        )

        await model.load()

        #expect(model.htmlState == .failed(LoadFailure(.invalidResponse)))
        #expect(model.htmlLoadRequest == nil)
        #expect(cookieStore.cookies.isEmpty)
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").isEmpty)
    }

    @Test func htmlNavigationPolicyKeepsPreviewPathAndOpensExternalLinks() throws {
        let base = baseAddress
        let previewURL = try #require(URL(
            string: "\(base)/api/agents/demo/workspace/preview/docs/page.html"
        ))
        let policy = WorkspaceHTMLNavigationPolicy(previewURL: previewURL)

        #expect(policy.decision(for: previewURL) == .allow)
        #expect(policy.decision(
            for: try #require(URL(string: "\(base)/api/agents/demo/workspace/preview/assets/app.css"))
        ) == .allow)

        let external = try #require(URL(string: "https://example.com/docs?q=1"))
        #expect(policy.decision(for: external) == .openExternal(external))

        let otherAgent = try #require(URL(
            string: "\(base)/api/agents/other/workspace/preview/assets/app.css"
        ))
        #expect(policy.decision(for: otherAgent) == .openExternal(otherAgent))

        let outsidePreview = try #require(URL(
            string: "\(base)/api/agents/demo/workspace/tree"
        ))
        #expect(policy.decision(for: outsidePreview) == .openExternal(outsidePreview))

        #expect(policy.decision(for: try #require(URL(string: "mailto:user@example.com"))) == .cancel)
        #expect(policy.decision(for: try #require(URL(string: "javascript:alert(1)"))) == .cancel)
        #expect(policy.decision(for: try #require(URL(string: "about:blank"))) == .allow)
        let encodedEscape = try #require(URL(
            string: "\(base)/api/agents/demo/workspace/preview/docs/%2e%2e/%2e%2e/secret.html"
        ))
        #expect(policy.decision(for: encodedEscape) == .cancel)
    }

    @Test func htmlLoadFailureClassificationDistinguishesTicketFileAndOtherErrors() {
        #expect(WorkspaceHTMLLoadFailure.httpStatus(200) == nil)
        #expect(WorkspaceHTMLLoadFailure.httpStatus(302) == nil)
        #expect(WorkspaceHTMLLoadFailure.httpStatus(401) == .ticketExpired)
        #expect(WorkspaceHTMLLoadFailure.httpStatus(403) == .ticketExpired)

        guard case .file(let notFound) = WorkspaceHTMLLoadFailure.httpStatus(404) else {
            Issue.record("404 应归类为文件错误")
            return
        }
        #expect(notFound.message == "无法加载页面（HTTP 404）。")

        guard case .other(let serverError) = WorkspaceHTMLLoadFailure.httpStatus(500) else {
            Issue.record("5xx 应归类为非文件错误")
            return
        }
        #expect(serverError.message == "无法加载页面（HTTP 500）。")

        #expect(WorkspaceHTMLLoadFailure.navigationError(URLError(.cancelled)) == nil)
        guard case .file = WorkspaceHTMLLoadFailure.navigationError(URLError(.fileDoesNotExist)) else {
            Issue.record("文件不存在应归类为文件错误")
            return
        }
        guard case .other(let networkFailure) = WorkspaceHTMLLoadFailure.navigationError(
            URLError(.notConnectedToInternet)
        ) else {
            Issue.record("网络错误应归类为非文件错误")
            return
        }
        #expect(networkFailure == LoadFailure(.network))
    }

    @Test func htmlTicketRejectedRenewsTicketOnceAndReloads() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let cookieStore = FakeHTMLCookieStore()
        let previewPath = "docs/page.html"
        let previewUrl = "/api/agents/demo/workspace/preview/\(previewPath)"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fpage.html",
            metadataJSON(
                path: previewPath,
                name: "page.html",
                size: 2048,
                previewType: "html",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.setSequence("POST", "/api/agents/demo/workspace/preview-ticket", [
            ticketOutcome(ticket: "stale-ticket"),
            ticketOutcome(ticket: "fresh-ticket"),
        ])
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: previewPath,
            htmlCookieStore: cookieStore
        )

        await model.load()
        let firstRequest = try #require(model.htmlLoadRequest)
        #expect(cookieStore.cookies.map(\.value) == ["stale-ticket"])

        await model.handleHTMLLoadFailure(
            requestID: firstRequest.id,
            failure: .ticketExpired
        )

        #expect(model.htmlState == .loading)
        let secondRequest = try #require(model.htmlLoadRequest)
        #expect(secondRequest.id != firstRequest.id)
        #expect(secondRequest.url == firstRequest.url)
        #expect(cookieStore.cookies.map(\.value) == ["stale-ticket", "fresh-ticket"])
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 2)

        model.handleHTMLLoadFinished(requestID: firstRequest.id)
        #expect(model.htmlState == .loading)
        model.handleHTMLLoadFinished(requestID: secondRequest.id)
        #expect(model.htmlState == .loaded)
    }

    @Test func htmlNonFileNavigationFailureRenewsTicketOnceAndRetries() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let cookieStore = FakeHTMLCookieStore()
        let previewPath = "docs/page.html"
        let previewUrl = "/api/agents/demo/workspace/preview/\(previewPath)"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fpage.html",
            metadataJSON(
                path: previewPath,
                name: "page.html",
                size: 2048,
                previewType: "html",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.setSequence("POST", "/api/agents/demo/workspace/preview-ticket", [
            ticketOutcome(ticket: "stale-ticket"),
            ticketOutcome(ticket: "fresh-ticket"),
        ])
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: previewPath,
            htmlCookieStore: cookieStore
        )

        await model.load()
        let firstRequest = try #require(model.htmlLoadRequest)

        await model.handleHTMLLoadFailure(
            requestID: firstRequest.id,
            failure: .other(LoadFailure(.network))
        )

        #expect(model.htmlState == .loading)
        let secondRequest = try #require(model.htmlLoadRequest)
        #expect(secondRequest.id != firstRequest.id)
        #expect(cookieStore.cookies.map(\.value) == ["stale-ticket", "fresh-ticket"])
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 2)
    }

    @Test func htmlRenewalRetriesCurrentPreviewURL() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let cookieStore = FakeHTMLCookieStore()
        let previewPath = "docs/page.html"
        let previewUrl = "/api/agents/demo/workspace/preview/\(previewPath)"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fpage.html",
            metadataJSON(
                path: previewPath,
                name: "page.html",
                size: 2048,
                previewType: "html",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.setSequence("POST", "/api/agents/demo/workspace/preview-ticket", [
            ticketOutcome(ticket: "stale-ticket"),
            ticketOutcome(ticket: "fresh-ticket"),
        ])
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: previewPath,
            htmlCookieStore: cookieStore
        )

        await model.load()
        let firstRequest = try #require(model.htmlLoadRequest)
        model.handleHTMLLoadFinished(requestID: firstRequest.id)
        let navigatedURL = try #require(URL(
            string: "\(baseAddress)/api/agents/demo/workspace/preview/docs/other.html"
        ))

        await model.handleHTMLLoadFailure(
            requestID: firstRequest.id,
            failure: .ticketExpired,
            failedURL: navigatedURL
        )

        let renewedRequest = try #require(model.htmlLoadRequest)
        #expect(renewedRequest.id != firstRequest.id)
        #expect(renewedRequest.url == navigatedURL)
        #expect(cookieStore.cookies.map(\.value) == ["stale-ticket", "fresh-ticket"])
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 2)
    }

    @Test func htmlFileLoadErrorFailsWithoutRenewingTicket() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let cookieStore = FakeHTMLCookieStore()
        let previewPath = "docs/missing.html"
        let previewUrl = "/api/agents/demo/workspace/preview/\(previewPath)"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fmissing.html",
            metadataJSON(
                path: previewPath,
                name: "missing.html",
                size: 100,
                previewType: "html",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.set(
            "POST",
            "/api/agents/demo/workspace/preview-ticket",
            ticketOutcome(ticket: "initial-ticket")
        )
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: previewPath,
            htmlCookieStore: cookieStore
        )

        await model.load()
        let request = try #require(model.htmlLoadRequest)
        let fileFailure = LoadFailure(message: "无法加载页面（HTTP 404）。")

        await model.handleHTMLLoadFailure(
            requestID: request.id,
            failure: .file(fileFailure)
        )

        #expect(model.htmlState == .failed(fileFailure))
        #expect(model.htmlLoadRequest == nil)
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 1)
        #expect(cookieStore.cookies.count == 1)
    }

    @Test func htmlSecondFailureShowsErrorAndManualRetryReloads() async throws {
        let stub = WorkspaceStub()
        let session = makeSession(stub)
        let cookieStore = FakeHTMLCookieStore()
        let previewPath = "docs/page.html"
        let previewUrl = "/api/agents/demo/workspace/preview/\(previewPath)"
        stub.setJSON(
            "GET",
            "/api/agents/demo/workspace/file?path=docs%2Fpage.html",
            metadataJSON(
                path: previewPath,
                name: "page.html",
                size: 2048,
                previewType: "html",
                status: "ready",
                previewUrl: previewUrl
            )
        )
        stub.setSequence("POST", "/api/agents/demo/workspace/preview-ticket", [
            ticketOutcome(ticket: "stale-ticket"),
            ticketOutcome(ticket: "first-renewal"),
            ticketOutcome(ticket: "manual-retry-ticket"),
        ])
        let model = WorkspaceFileModel(
            connection: makeConnection(stub, session: session),
            agentId: "demo",
            path: previewPath,
            htmlCookieStore: cookieStore
        )

        await model.load()
        let firstRequest = try #require(model.htmlLoadRequest)
        await model.handleHTMLLoadFailure(
            requestID: firstRequest.id,
            failure: .ticketExpired
        )
        let secondRequest = try #require(model.htmlLoadRequest)
        await model.handleHTMLLoadFailure(
            requestID: secondRequest.id,
            failure: .ticketExpired
        )

        #expect(model.htmlState == .failed(LoadFailure(
            message: "预览票据无效或已过期。",
            hint: "请重试。"
        )))
        #expect(model.htmlLoadRequest == nil)
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 2)
        #expect(cookieStore.cookies.map(\.value) == ["stale-ticket", "first-renewal"])

        await model.retryHTML()

        #expect(model.htmlState == .loading)
        let thirdRequest = try #require(model.htmlLoadRequest)
        #expect(thirdRequest.id != secondRequest.id)
        #expect(stub.requests("POST", "/api/agents/demo/workspace/preview-ticket").count == 3)
        #expect(cookieStore.cookies.map(\.value) == [
            "stale-ticket",
            "first-renewal",
            "manual-retry-ticket",
        ])
        model.handleHTMLLoadFinished(requestID: thirdRequest.id)
        #expect(model.htmlState == .loaded)
    }

    @Test func presentationLabelsIconsAndSizes() {
        #expect(WorkspacePresentation.typeLabel(for: WorkspacePreviewType.markdown) == "Markdown")
        #expect(WorkspacePresentation.typeLabel(for: .html) == "HTML")
        #expect(WorkspacePresentation.typeLabel(for: .image) == "图片")
        #expect(WorkspacePresentation.typeLabel(for: .unsupported) == "不支持预览")

        let directory = WorkspaceEntry(
            name: "docs",
            path: "docs",
            type: .directory,
            size: nil,
            previewType: nil
        )
        let markdown = WorkspaceEntry(
            name: "readme.md",
            path: "readme.md",
            type: .file,
            size: 120,
            previewType: .markdown
        )
        let unknown = WorkspaceEntry(
            name: "archive.zip",
            path: "archive.zip",
            type: .file,
            size: 40,
            previewType: nil
        )
        #expect(WorkspacePresentation.typeLabel(for: directory) == "文件夹")
        #expect(WorkspacePresentation.iconName(for: directory) == "folder")
        #expect(WorkspacePresentation.typeLabel(for: markdown) == "Markdown")
        #expect(WorkspacePresentation.iconName(for: markdown) == "doc.richtext")
        #expect(WorkspacePresentation.typeLabel(for: unknown) == "不支持预览")
        #expect(WorkspacePresentation.iconName(for: unknown) == "doc")

        #expect(WorkspacePresentation.formatFileSize(0) == "0 B")
        #expect(WorkspacePresentation.formatFileSize(1023) == "1023 B")
        #expect(WorkspacePresentation.formatFileSize(1024) == "1 KB")
        #expect(WorkspacePresentation.formatFileSize(1536) == "1.5 KB")
        #expect(WorkspacePresentation.formatFileSize(10 * 1024) == "10 KB")
        #expect(WorkspacePresentation.formatFileSize(10 * 1024 * 1024) == "10 MB")
        #expect(WorkspacePresentation.formatFileSize(1024 * 1024 * 1024) == "1 GB")
    }
}

@MainActor
private final class FakeHTMLCookieStore: WorkspaceHTMLCookieStoring {
    private(set) var cookies: [HTTPCookie] = []

    func setPreviewCookie(_ cookie: HTTPCookie) async {
        cookies.append(cookie)
    }
}
