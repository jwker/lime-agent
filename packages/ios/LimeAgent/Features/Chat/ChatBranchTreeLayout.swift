import Foundation

struct ChatBranchTreeEdge: Equatable {
    let id: String
    let fromRowId: String
    let toRowId: String
    let fromLane: Int
    let toLane: Int
    let active: Bool
}

struct ChatBranchTreeRow: Identifiable, Equatable {
    let id: String
    let node: ChatTreeNode
    let lane: Int
    let isBranchHead: Bool
    let isCollapsed: Bool
    let hiddenCount: Int

    var entryId: String { node.entryId }
}

struct ChatBranchTreeGraph: Equatable {
    let rows: [ChatBranchTreeRow]
    let edges: [ChatBranchTreeEdge]
    let maxLane: Int
}

struct ChatBranchNodeText: Equatable {
    let title: String
    let preview: String?
}

enum ChatBranchTreeLayout {
    static func collapsibleEntryIds(roots: [ChatTreeNode]) -> Set<String> {
        var ids = Set<String>()
        func visit(_ nodes: [ChatTreeNode]) {
            if nodes.count > 1 {
                for node in nodes where !node.children.isEmpty {
                    ids.insert(node.entryId)
                }
            }
            for node in nodes where !node.children.isEmpty {
                visit(node.children)
            }
        }
        visit(roots)
        return ids
    }

    static func pruneCollapsed(_ roots: [ChatTreeNode], collapsed: Set<String>) -> Set<String> {
        let valid = collapsibleEntryIds(roots: roots)
        return collapsed.intersection(valid)
    }

    static func countDescendants(_ node: ChatTreeNode) -> Int {
        node.children.reduce(0) { partial, child in
            partial + 1 + countDescendants(child)
        }
    }

    static func graph(
        roots: [ChatTreeNode],
        collapsed: Set<String>
    ) -> ChatBranchTreeGraph {
        let collapsible = collapsibleEntryIds(roots: roots)
        var rows: [ChatBranchTreeRow] = []
        var edges: [ChatBranchTreeEdge] = []
        var occupied = Set<Int>()
        var maxLane = 0

        func noteLane(_ lane: Int) {
            if lane > maxLane { maxLane = lane }
        }

        func allocateLane(parentLane: Int) -> Int {
            var lane = parentLane + 1
            while occupied.contains(lane) { lane += 1 }
            occupied.insert(lane)
            noteLane(lane)
            return lane
        }

        func visit(_ node: ChatTreeNode, lane: Int) {
            noteLane(lane)
            let isBranchHead = collapsible.contains(node.entryId)
            let isCollapsed = isBranchHead && collapsed.contains(node.entryId)
            rows.append(ChatBranchTreeRow(
                id: node.entryId,
                node: node,
                lane: lane,
                isBranchHead: isBranchHead,
                isCollapsed: isCollapsed,
                hiddenCount: isCollapsed ? countDescendants(node) : 0
            ))

            let children = isCollapsed ? [] : node.children
            guard !children.isEmpty else { return }

            var childLanes = [lane]
            var reserved: [Int] = []
            if children.count > 1 {
                for _ in 1..<children.count {
                    let childLane = allocateLane(parentLane: lane)
                    childLanes.append(childLane)
                    reserved.append(childLane)
                }
            }

            for (index, child) in children.enumerated() {
                edges.append(ChatBranchTreeEdge(
                    id: "\(node.entryId)->\(child.entryId)",
                    fromRowId: node.entryId,
                    toRowId: child.entryId,
                    fromLane: lane,
                    toLane: childLanes[index],
                    active: child.isActive
                ))
            }

            for (index, child) in children.enumerated() {
                visit(child, lane: childLanes[index])
            }

            for laneToRelease in reserved {
                occupied.remove(laneToRelease)
            }
        }

        if roots.count == 1, let root = roots.first {
            visit(root, lane: 0)
        } else if roots.count > 1 {
            var rootLanes = [0]
            var reserved: [Int] = []
            for _ in 1..<roots.count {
                let rootLane = allocateLane(parentLane: 0)
                rootLanes.append(rootLane)
                reserved.append(rootLane)
            }
            for (index, root) in roots.enumerated() {
                visit(root, lane: rootLanes[index])
            }
            for laneToRelease in reserved {
                occupied.remove(laneToRelease)
            }
        }

        return ChatBranchTreeGraph(rows: rows, edges: edges, maxLane: maxLane)
    }

    static func splitText(node: ChatTreeNode) -> ChatBranchNodeText {
        if let title = node.title, !title.isEmpty {
            let text = node.text.trimmingCharacters(in: .whitespacesAndNewlines)
            return ChatBranchNodeText(title: title, preview: text.isEmpty ? nil : text)
        }
        let text = node.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else {
            return ChatBranchNodeText(title: "（无内容）", preview: nil)
        }
        let lines = text.components(separatedBy: .newlines)
        let firstLine = lines.first?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let rest = lines.dropFirst().joined(separator: "\n").trimmingCharacters(in: .whitespacesAndNewlines)
        if !firstLine.isEmpty, !rest.isEmpty {
            return ChatBranchNodeText(title: firstLine, preview: rest)
        }
        let characters = Array(text)
        let terminators: Set<Character> = ["。", "！", "？", "!", "?"]
        let limit = min(characters.count, 60)
        for index in 0..<limit where terminators.contains(characters[index]) {
            let remainder = String(characters[(index + 1)...]).trimmingCharacters(in: .whitespacesAndNewlines)
            if !remainder.isEmpty {
                let title = String(characters[0...index]).trimmingCharacters(in: .whitespacesAndNewlines)
                return ChatBranchNodeText(title: title, preview: remainder)
            }
        }
        return ChatBranchNodeText(title: text, preview: nil)
    }
}
