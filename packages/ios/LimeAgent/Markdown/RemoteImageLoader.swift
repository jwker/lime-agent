import Foundation
import Observation

enum RemoteImageLoadState: Equatable, Sendable {
    case idle
    case loading
    case loaded(Data)
    case failed(LoadFailure)
}

@MainActor
@Observable
final class RemoteImageLoader {
    private let session: URLSession
    private(set) var states: [URL: RemoteImageLoadState] = [:]
    private var cache: [URL: Data] = [:]
    private var inFlight: [URL: Task<Void, Never>] = [:]

    init(session: URLSession = .shared) {
        self.session = session
    }

    func state(for url: URL) -> RemoteImageLoadState {
        states[url] ?? .idle
    }

    func loadIfNeeded(_ url: URL) async {
        if cache[url] != nil || inFlight[url] != nil {
            return
        }
        await load(url)
    }

    func load(_ url: URL) async {
        await load(url, force: false)
    }

    func retry(_ url: URL) async {
        if let existing = inFlight[url] {
            await existing.value
            return
        }
        cache[url] = nil
        await load(url, force: true)
    }

    private func load(_ url: URL, force: Bool) async {
        if !force, let cached = cache[url] {
            states[url] = .loaded(cached)
            return
        }
        if let existing = inFlight[url] {
            await existing.value
            return
        }

        states[url] = .loading
        let session = self.session
        let task = Task { @MainActor [weak self] in
            do {
                let data = try await Self.fetch(url: url, session: session)
                guard let self else { return }
                self.cache[url] = data
                self.states[url] = .loaded(data)
            } catch {
                guard let self else { return }
                self.states[url] = .failed(Self.failure(for: error))
            }
            self?.inFlight[url] = nil
        }
        inFlight[url] = task
        await task.value
    }

    private static func fetch(url: URL, session: URLSession) async throws -> Data {
        let (data, response) = try await session.data(from: url)
        guard let httpResponse = response as? HTTPURLResponse else {
            throw URLError(.badServerResponse)
        }
        guard (200..<300).contains(httpResponse.statusCode) else {
            throw RemoteImageHTTPError(statusCode: httpResponse.statusCode)
        }
        return data
    }

    private static func failure(for error: Error) -> LoadFailure {
        if let httpError = error as? RemoteImageHTTPError {
            return LoadFailure(message: "图片加载失败（\(httpError.statusCode)）。")
        }
        if error is URLError {
            return LoadFailure(.network)
        }
        return LoadFailure(.invalidResponse)
    }
}

private struct RemoteImageHTTPError: Error {
    let statusCode: Int
}
