import Foundation
import Observation

enum WorkspaceDirectoryState: Equatable {
    case loading
    case loaded([WorkspaceEntry])
    case failed(LoadFailure)
}

enum WorkspaceTreeRow: Equatable, Identifiable {
    case entry(WorkspaceEntry, depth: Int)
    case loading(path: String, depth: Int)
    case empty(path: String, depth: Int)
    case failed(path: String, depth: Int, failure: LoadFailure)

    var id: String {
        switch self {
        case .entry(let entry, _):
            return "entry:\(entry.path)"
        case .loading(let path, _):
            return "loading:\(path)"
        case .empty(let path, _):
            return "empty:\(path)"
        case .failed(let path, _, _):
            return "failed:\(path)"
        }
    }
}

@MainActor
@Observable
final class WorkspaceTreeModel {
    let agentId: String
    private(set) var rootState: WorkspaceDirectoryState = .loading
    private(set) var directories: [String: WorkspaceDirectoryState] = [:]
    private(set) var expandedPaths: Set<String> = []
    private(set) var isRefreshing = false

    private let connection: ConnectionModel
    private var loadGeneration = 0
    private var directoryGenerations: [String: Int] = [:]
    private var didAutoLoad = false

    init(connection: ConnectionModel, agentId: String) {
        self.connection = connection
        self.agentId = agentId
    }

    var workspaceEmpty: Bool {
        guard case .loaded(let entries) = rootState else { return false }
        return entries.isEmpty
    }

    func isExpanded(_ path: String) -> Bool {
        expandedPaths.contains(path)
    }

    var rows: [WorkspaceTreeRow] {
        guard case .loaded(let rootEntries) = rootState else { return [] }
        var result: [WorkspaceTreeRow] = []

        func walk(_ entries: [WorkspaceEntry], depth: Int) {
            for entry in entries {
                result.append(.entry(entry, depth: depth))
                guard entry.isDirectory, expandedPaths.contains(entry.path) else { continue }
                switch directories[entry.path] ?? .loading {
                case .loading:
                    result.append(.loading(path: entry.path, depth: depth + 1))
                case .failed(let failure):
                    result.append(.failed(path: entry.path, depth: depth + 1, failure: failure))
                case .loaded(let children):
                    if children.isEmpty {
                        result.append(.empty(path: entry.path, depth: depth + 1))
                    } else {
                        walk(children, depth: depth + 1)
                    }
                }
            }
        }

        walk(rootEntries, depth: 0)
        return result
    }

    func loadIfNeeded() async {
        guard !didAutoLoad else { return }
        didAutoLoad = true
        await load()
        if Task.isCancelled {
            didAutoLoad = false
        }
    }

    func load() async {
        loadGeneration += 1
        let generation = loadGeneration
        directoryGenerations = [:]
        rootState = .loading
        directories = [:]
        expandedPaths = []

        do {
            guard let client = connection.makeClient() else {
                guard generation == loadGeneration else { return }
                rootState = .failed(LoadFailure(.network))
                return
            }
            let response = try await client.fetchWorkspaceTree(agentId: agentId)
            guard !Task.isCancelled, generation == loadGeneration else { return }
            rootState = .loaded(response.entries)
            pruneRemovedChildDirectories(parentPath: "", entries: response.entries)
        } catch {
            guard !Task.isCancelled,
                  generation == loadGeneration,
                  let failure = loadFailure(from: error)
            else { return }
            rootState = .failed(failure)
        }
    }

    func refresh() async {
        guard !isRefreshing else { return }
        isRefreshing = true
        defer { isRefreshing = false }

        loadGeneration += 1
        let generation = loadGeneration
        guard let client = connection.makeClient() else {
            rootState = .failed(LoadFailure(.network))
            return
        }

        do {
            let response = try await client.fetchWorkspaceTree(agentId: agentId)
            guard !Task.isCancelled, generation == loadGeneration else { return }
            rootState = .loaded(response.entries)
            pruneRemovedChildDirectories(parentPath: "", entries: response.entries)
        } catch {
            guard !Task.isCancelled,
                  generation == loadGeneration,
                  let failure = loadFailure(from: error)
            else { return }
            rootState = .failed(failure)
            return
        }

        pruneCollapsedDirectoryCaches()
        let paths = expandedPaths.sorted { left, right in
            let leftDepth = left.split(separator: "/").count
            let rightDepth = right.split(separator: "/").count
            if leftDepth != rightDepth {
                return leftDepth < rightDepth
            }
            return left < right
        }
        for path in paths {
            guard !Task.isCancelled, generation == loadGeneration else { return }
            guard expandedPaths.contains(path) else { continue }
            await loadDirectory(path, refresh: true, client: client)
        }
    }

    func toggleDirectory(_ entry: WorkspaceEntry) async {
        guard entry.isDirectory else { return }
        if expandedPaths.contains(entry.path) {
            expandedPaths.remove(entry.path)
            return
        }
        expandedPaths.insert(entry.path)
        guard directories[entry.path] == nil else { return }
        guard let client = connection.makeClient() else {
            directories[entry.path] = .failed(LoadFailure(.network))
            return
        }
        await loadDirectory(entry.path, refresh: false, client: client)
    }

    func retryDirectory(path: String) async {
        expandedPaths.insert(path)
        guard let client = connection.makeClient() else {
            directories[path] = .failed(LoadFailure(.network))
            return
        }
        await loadDirectory(path, refresh: false, client: client)
    }

    private func loadDirectory(_ path: String, refresh: Bool, client: LimeClient) async {
        let generation = (directoryGenerations[path] ?? 0) + 1
        directoryGenerations[path] = generation
        if !refresh || directories[path] == nil {
            directories[path] = .loading
        }

        do {
            let response = try await client.fetchWorkspaceTree(agentId: agentId, path: path)
            guard !Task.isCancelled, directoryGenerations[path] == generation else { return }
            directories[path] = .loaded(response.entries)
            pruneRemovedChildDirectories(parentPath: path, entries: response.entries)
        } catch {
            guard !Task.isCancelled,
                  directoryGenerations[path] == generation,
                  let failure = loadFailure(from: error)
            else { return }
            directories[path] = .failed(failure)
        }
    }

    private func loadFailure(from error: any Error) -> LoadFailure? {
        if error is CancellationError {
            return nil
        }
        if let limeError = error as? LimeError {
            return limeError.isUnauthorized ? nil : LoadFailure(limeError)
        }
        return LoadFailure(.network)
    }

    private func pruneCollapsedDirectoryCaches() {
        for path in directories.keys where !expandedPaths.contains(path) {
            directories.removeValue(forKey: path)
            directoryGenerations.removeValue(forKey: path)
        }
    }

    private func pruneRemovedChildDirectories(parentPath: String, entries: [WorkspaceEntry]) {
        let childDirectories = Set(
            entries.filter(\.isDirectory).map(\.path)
        )
        let prefix = parentPath.isEmpty ? "" : "\(parentPath)/"
        for path in Array(expandedPaths) {
            guard path.hasPrefix(prefix) else { continue }
            let remainder = path.dropFirst(prefix.count)
            guard !remainder.isEmpty, !remainder.contains("/") else { continue }
            guard !childDirectories.contains(path) else { continue }
            removeDirectorySubtree(path)
        }
    }

    private func removeDirectorySubtree(_ path: String) {
        let prefix = "\(path)/"
        expandedPaths.remove(path)
        expandedPaths = expandedPaths.filter { !$0.hasPrefix(prefix) }
        for key in directories.keys where key == path || key.hasPrefix(prefix) {
            directories.removeValue(forKey: key)
            directoryGenerations.removeValue(forKey: key)
        }
    }
}
