import Foundation
import Testing
@testable import LimeAgent

@Suite("Chat branch tree layout")
struct ChatBranchTreeLayoutTests {
    private func user(
        _ entryId: String,
        _ text: String,
        isActive: Bool = false,
        isCurrent: Bool = false,
        children: [ChatTreeNode] = []
    ) -> ChatTreeNode {
        ChatTreeNode(
            entryId: entryId,
            kind: .userMessage,
            text: text,
            title: nil,
            createdAt: "2026-12-15T09:30:00.000Z",
            isActive: isActive,
            isCurrent: isCurrent,
            children: children
        )
    }

    private func assistant(
        _ entryId: String,
        _ text: String,
        isActive: Bool = false,
        isCurrent: Bool = false,
        children: [ChatTreeNode] = []
    ) -> ChatTreeNode {
        ChatTreeNode(
            entryId: entryId,
            kind: .assistantMessage,
            text: text,
            title: nil,
            createdAt: "2026-12-15T09:30:01.000Z",
            isActive: isActive,
            isCurrent: isCurrent,
            children: children
        )
    }

    private func branchingRoots() -> [ChatTreeNode] {
        [
            user("u1", "第一个问题", isActive: true, children: [
                assistant("a1", "第一段回答", isActive: true, children: [
                    user("u2", "第二个问题", children: [
                        assistant("a2a", "第二条分支回答"),
                    ]),
                    user("u3", "换个问法", isActive: true, children: [
                        assistant("a3", "第三条分支回答", isActive: true, isCurrent: true),
                    ]),
                ]),
            ]),
        ]
    }

    @Test func firstChildContinuesLaneAndSideBranchesGetNewLanes() {
        let graph = ChatBranchTreeLayout.graph(roots: branchingRoots(), collapsed: [])
        #expect(graph.rows.map(\.entryId) == ["u1", "a1", "u2", "a2a", "u3", "a3"])
        #expect(graph.rows.map(\.lane) == [0, 0, 0, 0, 1, 1])
        #expect(graph.maxLane == 1)
        #expect(graph.rows.map(\.isBranchHead) == [false, false, true, false, true, false])
        #expect(graph.edges == [
            ChatBranchTreeEdge(id: "u1->a1", fromRowId: "u1", toRowId: "a1", fromLane: 0, toLane: 0, active: true),
            ChatBranchTreeEdge(id: "a1->u2", fromRowId: "a1", toRowId: "u2", fromLane: 0, toLane: 0, active: false),
            ChatBranchTreeEdge(id: "a1->u3", fromRowId: "a1", toRowId: "u3", fromLane: 0, toLane: 1, active: true),
            ChatBranchTreeEdge(id: "u2->a2a", fromRowId: "u2", toRowId: "a2a", fromLane: 0, toLane: 0, active: false),
            ChatBranchTreeEdge(id: "u3->a3", fromRowId: "u3", toRowId: "a3", fromLane: 1, toLane: 1, active: true),
        ])
    }

    @Test func nestedBranchAvoidsOccupiedSiblingLanes() {
        let roots = [
            user("r", "根", isActive: true, children: [
                assistant("a", "回答", isActive: true, children: [
                    user("main", "主干", isActive: true, children: [
                        assistant("main-a", "主干回答", isActive: true, children: [
                            user("main-next", "主干继续", isActive: true, isCurrent: true),
                            user("side-inner", "内层分支", children: [
                                assistant("inner-child", "内层回答"),
                            ]),
                        ]),
                    ]),
                    user("side-outer", "外层分支", children: [
                        assistant("side-child", "外层回答"),
                    ]),
                ]),
            ]),
        ]
        let graph = ChatBranchTreeLayout.graph(roots: roots, collapsed: [])
        #expect(graph.rows.map(\.entryId) == [
            "r", "a", "main", "main-a", "main-next",
            "side-inner", "inner-child", "side-outer", "side-child",
        ])
        #expect(graph.rows.map(\.lane) == [0, 0, 0, 0, 0, 2, 2, 1, 1])
        #expect(graph.maxLane == 2)
        let edge = graph.edges.first(where: { $0.toRowId == "side-inner" })
        #expect(edge?.fromLane == 0)
        #expect(edge?.toLane == 2)
        #expect(edge?.active == false)
    }

    @Test func collapsingBranchHidesDescendantsAndCountsHiddenNodes() {
        let roots = branchingRoots()
        #expect(ChatBranchTreeLayout.collapsibleEntryIds(roots: roots) == ["u2", "u3"])

        let graph = ChatBranchTreeLayout.graph(roots: roots, collapsed: ["u2"])
        #expect(graph.rows.map(\.entryId) == ["u1", "a1", "u2", "u3", "a3"])
        let u2 = try! #require(graph.rows.first(where: { $0.entryId == "u2" }))
        #expect(u2.isCollapsed)
        #expect(u2.hiddenCount == 1)
        #expect(graph.edges.contains(where: { $0.toRowId == "a2a" }) == false)
        #expect(
            ChatBranchTreeLayout.pruneCollapsed(
                roots,
                collapsed: ["u1", "u2", "missing"]
            ) == ["u2"]
        )
    }

    @Test func multipleRootsGetIndependentLanes() {
        let roots = [
            user("r1", "第一根", children: [assistant("c1", "回答一")]),
            user("r2", "第二根", isActive: true, isCurrent: true),
        ]
        let graph = ChatBranchTreeLayout.graph(roots: roots, collapsed: [])
        #expect(graph.rows.map(\.entryId) == ["r1", "c1", "r2"])
        #expect(graph.rows.map(\.lane) == [0, 0, 1])
        #expect(graph.maxLane == 1)
        #expect(graph.edges.map(\.id) == ["r1->c1"])
    }

    @Test func splitsNodeTextIntoTitleAndPreview() {
        let explicit = ChatTreeNode(
            entryId: "a",
            kind: .process,
            text: "先想一下",
            title: "思考",
            createdAt: nil,
            isActive: true,
            isCurrent: false,
            children: []
        )
        #expect(ChatBranchTreeLayout.splitText(node: explicit) == ChatBranchNodeText(
            title: "思考",
            preview: "先想一下"
        ))
        #expect(
            ChatBranchTreeLayout.splitText(node: assistant("a", "第一行\n第二行\n第三行"))
                == ChatBranchNodeText(title: "第一行", preview: "第二行\n第三行")
        )
        #expect(
            ChatBranchTreeLayout.splitText(node: assistant("a", "第一句。第二句继续说明。"))
                == ChatBranchNodeText(title: "第一句。", preview: "第二句继续说明。")
        )
        #expect(
            ChatBranchTreeLayout.splitText(node: user("u", "短消息"))
                == ChatBranchNodeText(title: "短消息", preview: nil)
        )
    }
}
