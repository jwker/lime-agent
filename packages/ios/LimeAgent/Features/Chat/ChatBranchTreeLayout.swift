import Foundation

struct ChatBranchTreeLine: Equatable {
    let column: Int
    let active: Bool
}

struct ChatBranchTreeElbow: Equatable {
    let fromColumn: Int
    let toColumn: Int
    let active: Bool
}

struct ChatBranchTreeRow: Identifiable, Equatable {
    let id: String
    let node: ChatTreeNode
    let depth: Int
    let isBranchHead: Bool
    let isCollapsed: Bool
    let hiddenCount: Int
    let topLines: [ChatBranchTreeLine]
    let bottomLines: [ChatBranchTreeLine]
    let elbow: ChatBranchTreeElbow?

    var entryId: String { node.entryId }
}

struct ChatBranchNodeText: Equatable {
    let title: String
    let preview: String?
}

enum ChatBranchTreeLayout {
    private enum ParentLink {
        case root
        case chain
        case branch(parentDepth: Int, nextSiblingActive: Bool?)
    }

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

    static func rows(roots: [ChatTreeNode], collapsed: Set<String>) -> [ChatBranchTreeRow] {
        let collapsible = collapsibleEntryIds(roots: roots)
        var result: [ChatBranchTreeRow] = []

        func visit(
            _ node: ChatTreeNode,
            depth: Int,
            link: ParentLink,
            inheritedFullLines: [ChatBranchTreeLine]
        ) {
            let isBranchHead = collapsible.contains(node.entryId)
            let isCollapsed = isBranchHead && collapsed.contains(node.entryId)
            var topLines = inheritedFullLines
            var bottomLines = inheritedFullLines
            var elbow: ChatBranchTreeElbow?

            switch link {
            case .root:
                break
            case .chain:
                topLines.append(ChatBranchTreeLine(column: depth, active: node.isActive))
            case .branch(let parentDepth, let nextSiblingActive):
                topLines.append(ChatBranchTreeLine(column: parentDepth, active: node.isActive))
                if let nextSiblingActive {
                    bottomLines.append(ChatBranchTreeLine(column: parentDepth, active: nextSiblingActive))
                }
                elbow = ChatBranchTreeElbow(
                    fromColumn: parentDepth,
                    toColumn: depth,
                    active: node.isActive
                )
            }

            let visibleChildren = isCollapsed ? [] : node.children
            if let firstChild = visibleChildren.first {
                bottomLines.append(ChatBranchTreeLine(column: depth, active: firstChild.isActive))
            }

            result.append(ChatBranchTreeRow(
                id: node.entryId,
                node: node,
                depth: depth,
                isBranchHead: isBranchHead,
                isCollapsed: isCollapsed,
                hiddenCount: isCollapsed ? countDescendants(node) : 0,
                topLines: topLines,
                bottomLines: bottomLines,
                elbow: elbow
            ))

            let nextSiblingLine: ChatBranchTreeLine?
            if case .branch(let parentDepth, let nextSiblingActive) = link,
               let nextSiblingActive {
                nextSiblingLine = ChatBranchTreeLine(
                    column: parentDepth,
                    active: nextSiblingActive
                )
            } else {
                nextSiblingLine = nil
            }
            let descendantInherited = inheritedFullLines + (nextSiblingLine.map { [$0] } ?? [])

            if visibleChildren.count == 1, let child = visibleChildren.first {
                visit(child, depth: depth, link: .chain, inheritedFullLines: descendantInherited)
            } else if visibleChildren.count > 1 {
                for (index, child) in visibleChildren.enumerated() {
                    let next = index + 1 < visibleChildren.count ? visibleChildren[index + 1] : nil
                    visit(
                        child,
                        depth: depth + 1,
                        link: .branch(
                            parentDepth: depth,
                            nextSiblingActive: next?.isActive
                        ),
                        inheritedFullLines: descendantInherited
                    )
                }
            }
        }

        if roots.count == 1, let root = roots.first {
            visit(root, depth: 0, link: .root, inheritedFullLines: [])
        } else {
            for (index, root) in roots.enumerated() {
                let next = index + 1 < roots.count ? roots[index + 1] : nil
                visit(
                    root,
                    depth: 0,
                    link: .branch(
                        parentDepth: -1,
                        nextSiblingActive: next?.isActive
                    ),
                    inheritedFullLines: []
                )
            }
        }
        return result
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
