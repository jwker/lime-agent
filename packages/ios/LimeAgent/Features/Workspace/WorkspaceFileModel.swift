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

    private let connection: ConnectionModel
    private var loadGeneration = 0
    private var imageGeneration = 0
    private var ticketExpiresAt: Date?

    init(connection: ConnectionModel, agentId: String, path: String) {
        self.connection = connection
        self.agentId = agentId
        self.path = path
    }

    var isSVGImage: Bool {
        guard case .loaded(let metadata) = state else { return false }
        let candidates = [metadata.path, metadata.previewUrl, metadata.name].compactMap { $0 }
        return candidates.contains { candidate in
            let withoutQuery = candidate.split(separator: "?", maxSplits: 1).first.map(String.init) ?? candidate
            return withoutQuery.lowercased().hasSuffix(".svg")
        }
    }

    func load() async {
        loadGeneration += 1
        let generation = loadGeneration
        imageGeneration += 1
        let currentImageGeneration = imageGeneration
        state = .loading
        imageState = .idle

        guard let client = connection.makeClient() else {
            guard generation == loadGeneration else { return }
            state = .failed(LoadFailure(.network))
            return
        }

        do {
            let metadata = try await client.fetchWorkspaceFile(agentId: agentId, path: path)
            guard !Task.isCancelled, generation == loadGeneration else { return }
            state = .loaded(metadata)
            guard metadata.isReadyImage else { return }
            await loadImage(for: metadata, generation: currentImageGeneration, client: client)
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

    private func ensureTicket(client: LimeClient) async throws {
        if let expiry = ticketExpiresAt, expiry > Date() {
            return
        }
        let ticket = try await client.fetchPreviewTicket(agentId: agentId)
        ticketExpiresAt = Timestamp.parse(ticket.expiresAt)
    }
}
