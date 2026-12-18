import Foundation
import Observation

enum WorkspaceFileState: Equatable {
    case loading
    case loaded(WorkspaceFileMetadata)
    case failed(LoadFailure)
}

enum WorkspaceImageState: Equatable {
    case idle
    case loading
    case loaded(Data)
    case failed(LoadFailure)
}

@MainActor
@Observable
final class WorkspaceFileModel {
    let agentId: String
    let path: String
    private(set) var state: WorkspaceFileState = .loading
    private(set) var imageState: WorkspaceImageState = .idle
    private(set) var markdownImageStates: [String: WorkspaceImageState] = [:]

    private let connection: ConnectionModel
    private var loadGeneration = 0
    private var imageGeneration = 0
    private var ticketExpiresAt: Date?
    private var markdownImageTargets: [String: WorkspaceMarkdownImage] = [:]
    private var markdownImageAttempts: [String: Int] = [:]

    init(connection: ConnectionModel, agentId: String, path: String) {
        self.connection = connection
        self.agentId = agentId
        self.path = path
    }

    var isSVGImage: Bool {
        guard case .loaded(let metadata) = state else { return false }
        let candidates = [metadata.path, metadata.previewUrl, metadata.name].compactMap { $0 }
        return candidates.contains { WorkspacePresentation.isSVGPath($0) }
    }

    func load() async {
        loadGeneration += 1
        let generation = loadGeneration
        imageGeneration += 1
        let currentImageGeneration = imageGeneration
        state = .loading
        imageState = .idle
        markdownImageStates = [:]
        markdownImageTargets = [:]
        markdownImageAttempts = [:]

        guard let client = connection.makeClient() else {
            guard generation == loadGeneration else { return }
            state = .failed(LoadFailure(.network))
            return
        }

        do {
            let metadata = try await client.fetchWorkspaceFile(agentId: agentId, path: path)
            guard !Task.isCancelled, generation == loadGeneration else { return }
            if metadata.isReadyMarkdown && metadata.content == nil {
                state = .failed(LoadFailure(.invalidResponse))
                return
            }
            state = .loaded(metadata)
            if metadata.isReadyImage {
                await loadImage(for: metadata, generation: currentImageGeneration, client: client)
            } else if metadata.isReadyMarkdown, let content = metadata.content {
                await loadMarkdownImages(
                    for: metadata,
                    content: content,
                    generation: generation,
                    client: client
                )
            }
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if error.isUnauthorized || Task.isCancelled || generation != loadGeneration {
                return
            }
            state = .failed(LoadFailure(error))
        } catch {
            guard !Task.isCancelled, generation == loadGeneration else { return }
            state = .failed(LoadFailure(.network))
        }
    }

    func retryImage() async {
        guard case .loaded(let metadata) = state, metadata.isReadyImage else { return }
        imageGeneration += 1
        let generation = imageGeneration
        guard let client = connection.makeClient() else {
            imageState = .failed(LoadFailure(.network))
            return
        }
        await loadImage(for: metadata, generation: generation, client: client)
    }

    private func loadImage(
        for metadata: WorkspaceFileMetadata,
        generation: Int,
        client: LimeClient
    ) async {
        guard generation == imageGeneration else { return }
        imageState = .loading

        do {
            try await ensureTicket(client: client)
            guard !Task.isCancelled, generation == imageGeneration else { return }
            guard let previewUrl = metadata.previewUrl, !previewUrl.isEmpty else {
                imageState = .failed(LoadFailure(.invalidResponse))
                return
            }
            let data = try await client.fetchWorkspacePreviewImage(previewUrl: previewUrl)
            guard !Task.isCancelled, generation == imageGeneration else { return }
            imageState = .loaded(data)
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if case .server(let status, _, _, _) = error, status == 401 || status == 403 {
                ticketExpiresAt = nil
            }
            if error.isUnauthorized || Task.isCancelled || generation != imageGeneration {
                return
            }
            imageState = .failed(LoadFailure(error))
        } catch {
            guard !Task.isCancelled, generation == imageGeneration else { return }
            imageState = .failed(LoadFailure(.network))
        }
    }

    func markdownImageState(for target: WorkspaceMarkdownImage) -> WorkspaceImageState {
        markdownImageStates[target.path] ?? .loading
    }

    func retryMarkdownImage(path: String) async {
        guard case .loaded(let metadata) = state,
              metadata.isReadyMarkdown,
              let target = markdownImageTargets[path] else { return }
        let generation = loadGeneration
        let attempt = (markdownImageAttempts[path] ?? 0) + 1
        markdownImageAttempts[path] = attempt
        markdownImageStates[path] = .loading
        guard let client = connection.makeClient() else {
            markdownImageStates[path] = .failed(LoadFailure(.network))
            return
        }
        let ticketResult = await ensureMarkdownTicket(client: client)
        guard !Task.isCancelled,
              generation == loadGeneration,
              markdownImageAttempts[path] == attempt
        else { return }
        switch ticketResult {
        case .ready:
            break
        case .cancelled:
            return
        case .failed(let failure):
            markdownImageStates[path] = .failed(failure)
            return
        }
        await fetchMarkdownImage(
            target,
            generation: generation,
            attempt: attempt,
            client: client
        )
    }

    private func loadMarkdownImages(
        for metadata: WorkspaceFileMetadata,
        content: String,
        generation: Int,
        client: LimeClient
    ) async {
        let targets = WorkspaceMarkdownResolver.imageTargets(
            in: content,
            baseFilePath: metadata.path,
            agentId: agentId
        )
        guard !targets.isEmpty else { return }
        markdownImageTargets = Dictionary(
            uniqueKeysWithValues: targets.map { ($0.path, $0) }
        )
        for target in targets {
            markdownImageAttempts[target.path] = 1
            markdownImageStates[target.path] = .loading
        }

        let ticketResult = await ensureMarkdownTicket(client: client)
        guard !Task.isCancelled, generation == loadGeneration else { return }
        switch ticketResult {
        case .ready:
            break
        case .cancelled:
            return
        case .failed(let failure):
            for target in targets where markdownImageAttempts[target.path] == 1 {
                markdownImageStates[target.path] = .failed(failure)
            }
            return
        }

        for target in targets {
            guard !Task.isCancelled, generation == loadGeneration else { return }
            await fetchMarkdownImage(
                target,
                generation: generation,
                attempt: 1,
                client: client
            )
        }
    }

    private func fetchMarkdownImage(
        _ target: WorkspaceMarkdownImage,
        generation: Int,
        attempt: Int,
        client: LimeClient
    ) async {
        do {
            let data = try await client.fetchWorkspacePreviewImage(
                previewUrl: target.previewUrl
            )
            guard !Task.isCancelled,
                  generation == loadGeneration,
                  markdownImageAttempts[target.path] == attempt
            else { return }
            markdownImageStates[target.path] = .loaded(data)
        } catch is CancellationError {
            return
        } catch let error as LimeError {
            if case .server(let status, _, _, _) = error, status == 401 || status == 403 {
                ticketExpiresAt = nil
            }
            if error.isUnauthorized || Task.isCancelled || generation != loadGeneration ||
                markdownImageAttempts[target.path] != attempt {
                return
            }
            markdownImageStates[target.path] = .failed(LoadFailure(error))
        } catch {
            guard !Task.isCancelled,
                  generation == loadGeneration,
                  markdownImageAttempts[target.path] == attempt
            else { return }
            markdownImageStates[target.path] = .failed(LoadFailure(.network))
        }
    }

    private enum TicketRequestResult {
        case ready
        case cancelled
        case failed(LoadFailure)
    }

    private func ensureMarkdownTicket(client: LimeClient) async -> TicketRequestResult {
        do {
            try await ensureTicket(client: client)
            return .ready
        } catch is CancellationError {
            return .cancelled
        } catch {
            if let limeError = error as? LimeError, limeError.isUnauthorized {
                return .cancelled
            }
            return .failed(markdownImageFailure(from: error))
        }
    }

    private func markdownImageFailure(from error: any Error) -> LoadFailure {
        if let limeError = error as? LimeError {
            return LoadFailure(limeError)
        }
        return LoadFailure(.network)
    }

    private func ensureTicket(client: LimeClient) async throws {
        if let expiry = ticketExpiresAt, expiry > Date() {
            return
        }
        let ticket = try await client.fetchPreviewTicket(agentId: agentId)
        ticketExpiresAt = Timestamp.parse(ticket.expiresAt)
    }
}
