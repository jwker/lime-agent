import Foundation

@MainActor
final class TaskScope {
    private var tasks: [UUID: Task<Void, Never>] = [:]

    func launch(_ operation: @escaping @MainActor () async -> Void) {
        let id = UUID()
        let task = Task { @MainActor [weak self] in
            await operation()
            self?.tasks[id] = nil
        }
        tasks[id] = task
    }

    func cancelAll() {
        let activeTasks = Array(tasks.values)
        tasks.removeAll()
        for task in activeTasks {
            task.cancel()
        }
    }
}
