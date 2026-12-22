import Foundation
import Testing
@testable import LimeAgent

@MainActor
@Suite("Remote image loader")
struct RemoteImageLoaderTests {
    private let url = URL(string: "https://images.example.com/a.png")!

    @Test func successfulLoadCachesDataAndDoesNotRefetch() async {
        let data = Data([0x89, 0x50, 0x4E, 0x47])
        let server = StubServer(outcome: .response(
            status: 200,
            headers: ["Content-Type": "image/png"],
            body: data
        ))
        let loader = RemoteImageLoader(session: server.makeSession())

        #expect(loader.state(for: url) == .idle)
        await loader.loadIfNeeded(url)
        #expect(loader.state(for: url) == .loaded(data))
        #expect(server.requests.count == 1)

        await loader.loadIfNeeded(url)
        await loader.load(url)
        #expect(loader.state(for: url) == .loaded(data))
        #expect(server.requests.count == 1)
    }

    @Test func networkFailureShowsFailureAndRetrySucceeds() async {
        let data = Data([1, 2, 3, 4])
        let server = StubServer(outcome: .failure(URLError(.notConnectedToInternet)))
        let loader = RemoteImageLoader(session: server.makeSession())

        await loader.loadIfNeeded(url)
        #expect(loader.state(for: url) == .failed(LoadFailure(.network)))
        #expect(server.requests.count == 1)

        server.setOutcome(.response(
            status: 200,
            headers: ["Content-Type": "image/png"],
            body: data
        ))
        await loader.retry(url)
        #expect(loader.state(for: url) == .loaded(data))
        #expect(server.requests.count == 2)
    }

    @Test func httpErrorReportsStatusCodeAndRetryRefetches() async {
        let data = Data([5, 6])
        let server = StubServer(outcome: .response(
            status: 404,
            headers: [:],
            body: Data()
        ))
        let loader = RemoteImageLoader(session: server.makeSession())

        await loader.load(url)
        #expect(
            loader.state(for: url)
                == .failed(LoadFailure(message: "图片加载失败（404）。"))
        )

        server.setOutcome(.response(
            status: 200,
            headers: ["Content-Type": "image/png"],
            body: data
        ))
        await loader.retry(url)
        #expect(loader.state(for: url) == .loaded(data))
        #expect(server.requests.count == 2)
    }

    @Test func concurrentRequestsDeduplicateInFlightLoads() async {
        let data = Data([7, 8, 9])
        let stream = StubStream()
        let server = StubServer(outcome: .stream(stream))
        let loader = RemoteImageLoader(session: server.makeSession())

        let first = Task { await loader.loadIfNeeded(url) }
        await server.waitForRequestCount(1)
        #expect(loader.state(for: url) == .loading)

        let second = Task { await loader.loadIfNeeded(url) }
        await Task.yield()
        #expect(server.requests.count == 1)

        stream.send(data)
        stream.finish()
        await first.value
        await second.value

        #expect(loader.state(for: url) == .loaded(data))
        #expect(server.requests.count == 1)
    }
}
