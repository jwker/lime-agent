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
    private(set) var markdownOutline: [MarkdownOutlineEntry] = []
    private(set) var htmlState: WorkspaceHTMLState = .idle
    private(set) var htmlLoadRequest: WorkspaceHTMLLoadRequest?

    private let connection: ConnectionModel
    private var injectedHTMLCookieStore: (any WorkspaceHTMLCookieStoring)?
    private var loadGeneration = 0
    private var imageGeneration = 0
    private var htmlGeneration = 0
    private var htmlLoadSequence = 0
    private var htmlAutoRenewed = false
    private var htmlCurrentURL: URL?
    private var ticketExpiresAt: Date?
    private var markdownImageTargets: [String: WorkspaceMarkdownImage] = [:]
    private var markdownImageAttempts: [String: Int] = [:]

    init(
        connection: ConnectionModel,
        agentId: String,
        path: String,
        htmlCookieStore: (any WorkspaceHTMLCookieStoring)? = nil
    ) {
        self.connection = connection
        self.agentId = agentId
        self.path = path
        self.injectedHTMLCookieStore = htmlCookieStore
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
        htmlGeneration += 1
        let currentHTMLGeneration = htmlGeneration
        state = .loading
        imageState = .idle
        markdownImageStates = [:]
        markdownOutline = []
        markdownImageTargets = [:]
        markdownImageAttempts = [:]
        htmlState = .idle
        htmlLoadRequest = nil
        htmlAutoRenewed = false
        htmlCurrentURL = nil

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
            if metadata.isReadyMarkdown, let content = metadata.content {
                markdownOutline = MarkdownHeadingSlugger.outline(in: content)
            }
            state = .loaded(metadata)
            if metadata.isReadyImage {
                await loadImage(for: metadata, generation: currentImageGeneration, client: client)
            } else if metadata.isReadyHTML {
                await prepareHTMLPreview(
                    for: metadata,
                    generation: currentHTMLGeneration,
                    client: client
                )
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

        let ticketResult = await ensurePreviewTicket(client: client)
        guard !Task.isCancelled, generation == imageGeneration else { return }
        switch ticketResult {
        case .ready:
            break
        case .cancelled:
            return
        case .failed(let failure):
            imageState = .failed(failure)
            return
        }

        guard let previewUrl = metadata.previewUrl, !previewUrl.isEmpty else {
            imageState = .failed(LoadFailure(.invalidResponse))
            return
        }
        let result = await fetchPreviewImage(previewUrl: previewUrl, client: client) {
            !Task.isCancelled && generation == self.imageGeneration
        }
        guard !Task.isCancelled, generation == imageGeneration else { return }
        switch result {
        case .loaded(let data):
            imageState = .loaded(data)
        case .failed(let failure):
            imageState = .failed(failure)
        case .cancelled:
            return
        }
    }

    // MARK: - HTML preview

    func retryHTML() async {
        guard case .loaded(let metadata) = state, metadata.isReadyHTML else { return }
        htmlGeneration += 1
        let generation = htmlGeneration
        htmlAutoRenewed = false
        guard let client = connection.makeClient() else {
            htmlLoadRequest = nil
            htmlState = .failed(LoadFailure(.network))
            return
        }
        await prepareHTMLPreview(
            for: metadata,
            generation: generation,
            client: client,
            requestedURL: htmlCurrentURL
        )
    }

    func handleHTMLLoadFinished(requestID: Int, url: URL? = nil) {
        guard let request = htmlLoadRequest, request.id == requestID else { return }
        if let url,
           let scheme = url.scheme?.lowercased(),
           scheme == "http" || scheme == "https",
           WorkspaceHTMLNavigationPolicy(previewURL: request.url).decision(for: url) == .allow {
            htmlCurrentURL = url
        }
        htmlAutoRenewed = false
        htmlState = .loaded
    }

    func handleHTMLLoadFailure(
        requestID: Int,
        failure: WorkspaceHTMLLoadFailure,
        failedURL: URL? = nil
    ) async {
        guard let request = htmlLoadRequest, request.id == requestID else { return }
        htmlLoadRequest = nil
        if let failedURL {
            htmlCurrentURL = failedURL
        }

        if case .file(let fileFailure) = failure {
            htmlState = .failed(fileFailure)
            return
        }
        if case .ticketExpired = failure {
            ticketExpiresAt = nil
        }
        guard case .loaded(let metadata) = state, metadata.isReadyHTML else { return }
        guard !htmlAutoRenewed else {
            htmlState = .failed(Self.htmlFailure(failure))
            return
        }
        htmlAutoRenewed = true
        guard let client = connection.makeClient() else {
            htmlState = .failed(LoadFailure(.network))
            return
        }
        await prepareHTMLPreview(
            for: metadata,
            generation: htmlGeneration,
            client: client,
            forceRenewTicket: true,
            requestedURL: htmlCurrentURL ?? request.url
        )
    }

    private func prepareHTMLPreview(
        for metadata: WorkspaceFileMetadata,
        generation: Int,
        client: LimeClient,
        forceRenewTicket: Bool = false,
        requestedURL: URL? = nil
    ) async {
        guard !Task.isCancelled, generation == htmlGeneration else { return }
        htmlState = .loading
        htmlLoadRequest = nil

        guard let url = resolvedHTMLURL(
            for: metadata,
            client: client,
            requestedURL: requestedURL
        ) else {
            htmlState = .failed(LoadFailure(.invalidResponse))
            return
        }
        let ticketResult = await ensurePreviewTicket(
            client: client,
            forceRenew: forceRenewTicket
        )
        guard !Task.isCancelled, generation == htmlGeneration else { return }
        switch ticketResult {
        case .ready:
            break
        case .cancelled:
            return
        case .failed(let failure):
            htmlState = .failed(failure)
            return
        }

        guard let cookie = client.workspacePreviewCookie(for: url) else {
            htmlState = .failed(LoadFailure(.invalidResponse))
            return
        }
        let store = htmlCookieStore
        await store.setPreviewCookie(cookie)
        guard !Task.isCancelled, generation == htmlGeneration else { return }

        htmlCurrentURL = url
        htmlLoadSequence += 1
        htmlLoadRequest = WorkspaceHTMLLoadRequest(id: htmlLoadSequence, url: url)
    }

    private func resolvedHTMLURL(
        for metadata: WorkspaceFileMetadata,
        client: LimeClient,
        requestedURL: URL? = nil
    ) -> URL? {
        guard let previewUrl = metadata.previewUrl, !previewUrl.isEmpty,
              let initialURL = client.resolveWorkspacePreviewURL(previewUrl) else {
            return nil
        }
        if let requestedURL,
           let scheme = requestedURL.scheme?.lowercased(),
           scheme == "http" || scheme == "https",
           WorkspaceHTMLNavigationPolicy(previewURL: initialURL).decision(for: requestedURL) == .allow {
            return requestedURL
        }
        return initialURL
    }

    private var htmlCookieStore: any WorkspaceHTMLCookieStoring {
        if let injectedHTMLCookieStore {
            return injectedHTMLCookieStore
        }
        let store = WebKitHTMLCookieStore()
        injectedHTMLCookieStore = store
        return store
    }

    private static func htmlFailure(_ failure: WorkspaceHTMLLoadFailure) -> LoadFailure {
        switch failure {
        case .ticketExpired:
            return LoadFailure(message: "预览票据无效或已过期。", hint: "请重试。")
        case .file(let loadFailure), .other(let loadFailure):
            return loadFailure
        }
    }

    // MARK: - Markdown images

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
        let ticketResult = await ensurePreviewTicket(client: client)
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

        let ticketResult = await ensurePreviewTicket(client: client)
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
        let result = await fetchPreviewImage(
            previewUrl: target.previewUrl,
            client: client
        ) {
            !Task.isCancelled
                && generation == self.loadGeneration
                && self.markdownImageAttempts[target.path] == attempt
        }
        guard !Task.isCancelled,
              generation == loadGeneration,
              markdownImageAttempts[target.path] == attempt
        else { return }
        switch result {
        case .loaded(let data):
            markdownImageStates[target.path] = .loaded(data)
        case .failed(let failure):
            markdownImageStates[target.path] = .failed(failure)
        case .cancelled:
            return
        }
    }

    // MARK: - Preview images and tickets

    private enum PreviewImageResult {
        case loaded(Data)
        case failed(LoadFailure)
        case cancelled
    }

    private enum PreviewImageFetchResult {
        case loaded(Data)
        case ticketRejected(LoadFailure)
        case failed(LoadFailure)
        case cancelled
    }

    private func fetchPreviewImage(
        previewUrl: String,
        client: LimeClient,
        isCurrent: @escaping () -> Bool
    ) async -> PreviewImageResult {
        let first = await fetchPreviewImageOnce(
            previewUrl: previewUrl,
            client: client,
            isCurrent: isCurrent
        )
        if case .ticketRejected = first {
            return await renewAndRetryPreviewImage(
                previewUrl: previewUrl,
                client: client,
                isCurrent: isCurrent
            )
        }
        return Self.previewImageResult(from: first)
    }

    private func renewAndRetryPreviewImage(
        previewUrl: String,
        client: LimeClient,
        isCurrent: @escaping () -> Bool
    ) async -> PreviewImageResult {
        guard isCurrent() else { return .cancelled }
        ticketExpiresAt = nil
        let ticketResult = await ensurePreviewTicket(
            client: client,
            forceRenew: true
        )
        guard isCurrent() else { return .cancelled }
        switch ticketResult {
        case .ready:
            break
        case .cancelled:
            return .cancelled
        case .failed(let failure):
            return .failed(failure)
        }

        let second = await fetchPreviewImageOnce(
            previewUrl: previewUrl,
            client: client,
            isCurrent: isCurrent
        )
        if case .ticketRejected(let failure) = second {
            ticketExpiresAt = nil
            return .failed(failure)
        }
        return Self.previewImageResult(from: second)
    }

    private static func previewImageResult(
        from result: PreviewImageFetchResult
    ) -> PreviewImageResult {
        switch result {
        case .loaded(let data):
            return .loaded(data)
        case .failed(let failure), .ticketRejected(let failure):
            return .failed(failure)
        case .cancelled:
            return .cancelled
        }
    }

    private func fetchPreviewImageOnce(
        previewUrl: String,
        client: LimeClient,
        isCurrent: @escaping () -> Bool
    ) async -> PreviewImageFetchResult {
        do {
            let data = try await client.fetchWorkspacePreviewImage(previewUrl: previewUrl)
            guard isCurrent() else { return .cancelled }
            return .loaded(data)
        } catch is CancellationError {
            return .cancelled
        } catch let error as LimeError {
            guard isCurrent(), !error.isUnauthorized else { return .cancelled }
            if Self.isTicketRejected(error) {
                return .ticketRejected(LoadFailure(error))
            }
            return .failed(LoadFailure(error))
        } catch {
            guard isCurrent() else { return .cancelled }
            return .failed(LoadFailure(.network))
        }
    }

    private static func isTicketRejected(_ error: LimeError) -> Bool {
        guard case .server(let status, _, _, let code) = error else { return false }
        if status == 401 {
            return true
        }
        guard status == 403 else { return false }
        guard let code else { return true }
        return code == "PREVIEW_TICKET_INVALID" || code == "PREVIEW_TICKET_FORBIDDEN"
    }

    private enum TicketRequestResult {
        case ready
        case cancelled
        case failed(LoadFailure)
    }

    private func ensurePreviewTicket(
        client: LimeClient,
        forceRenew: Bool = false
    ) async -> TicketRequestResult {
        if forceRenew {
            ticketExpiresAt = nil
        }
        do {
            try await ensureTicket(client: client)
            return .ready
        } catch is CancellationError {
            return .cancelled
        } catch {
            if let limeError = error as? LimeError, limeError.isUnauthorized {
                return .cancelled
            }
            return .failed(previewFailure(from: error))
        }
    }

    private func previewFailure(from error: any Error) -> LoadFailure {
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
