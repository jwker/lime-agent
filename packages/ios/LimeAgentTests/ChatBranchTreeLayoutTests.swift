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

    @Test func compactLayoutKeepsSingleChainsAtSameDepth() {
        let rows = ChatBranchTreeLayout.rows(roots: branchingRoots(), collapsed: [])
        #expect(rows.map(\.entryId) == ["u1", "a1", "u2", "a2a", "u3", "a3"])
        #expect(rows.map(\.depth) == [0, 0, 1, 1, 1, 1])
        #expect(rows.first(where: { $0.entryId == "u1" })?.isBranchHead == false)
        #expect(rows.first(where: { $0.entryId == "u2" })?.isBranchHead == true)
        #expect(rows.first(where: { $0.entryId == "u3" })?.isBranchHead == true)
    }

    @Test func linesAndElbowsReflectActivePath() {
        let rows = ChatBranchTreeLayout.rows(roots: branchingRoots(), collapsed: [])
        let byId = Dictionary(uniqueKeysWithValues: rows.map { ($0.entryId, $0) })

        #expect(byId["u1"]?.topLines == [])
        #expect(byId["u1"]?.bottomLines == [
            ChatBranchTreeLine(column: 0, active: true),
        ])
        #expect(byId["a1"]?.topLines == [
            ChatBranchTreeLine(column: 0, active: true),
        ])
        #expect(byId["a1"]?.bottomLines == [
            ChatBranchTreeLine(column: 0, active: false),
        ])

        let u2 = try! #require(byId["u2"])
        #expect(u2.elbow == ChatBranchTreeElbow(fromColumn: 0, toColumn: 1, active: false))
        #expect(u2.topLines.contains(ChatBranchTreeLine(column: 0, active: false)))
        #expect(u2.bottomLines.contains(ChatBranchTreeLine(column: 0, active: true)))
        #expect(u2.bottomLines.contains(ChatBranchTreeLine(column: 1, active: false)))

        let a2a = try! #require(byId["a2a"])
        #expect(a2a.topLines == [
            ChatBranchTreeLine(column: 0, active: true),
            ChatBranchTreeLine(column: 1, active: false),
        ])
        #expect(a2a.bottomLines == [
            ChatBranchTreeLine(column: 0, active: true),
        ])

        let u3 = try! #require(byId["u3"])
        #expect(u3.elbow == ChatBranchTreeElbow(fromColumn: 0, toColumn: 1, active: true))
        #expect(u3.topLines == [ChatBranchTreeLine(column: 0, active: true)])
        #expect(u3.bottomLines == [ChatBranchTreeLine(column: 1, active: true)])

        let a3 = try! #require(byId["a3"])
        #expect(a3.topLines == [ChatBranchTreeLine(column: 1, active: true)])
        #expect(a3.bottomLines == [])
    }

    @Test func collapsingBranchHidesDescendantsAndCountsHiddenNodes() {
        let roots = branchingRoots()
        #expect(ChatBranchTreeLayout.collapsibleEntryIds(roots: roots) == ["u2", "u3"])

        let rows = ChatBranchTreeLayout.rows(roots: roots, collapsed: ["u2"])
        #expect(rows.map(\.entryId) == ["u1", "a1", "u2", "u3", "a3"])
        let u2 = try! #require(rows.first(where: { $0.entryId == "u2" }))
        #expect(u2.isCollapsed)
        #expect(u2.hiddenCount == 1)
        #expect(u2.bottomLines == [ChatBranchTreeLine(column: 0, active: true)])
        #expect(!u2.bottomLines.contains(ChatBranchTreeLine(column: 1, active: false)))
        #expect(
            ChatBranchTreeLayout.pruneCollapsed(
                roots,
                collapsed: ["u1", "u2", "missing"]
            ) == ["u2"]
        )
        #expect(
            ChatBranchTreeLayout.splitText(node: u2.node).title == "第二个问题"
        )
    }

    @Test func multipleRootsDrawRootBranches() {
        let roots = [
            user("r1", "第一根", children: [assistant("c1", "回答一")]),
            user("r2", "第二根", isActive: true, isCurrent: true),
        ]
        let rows = ChatBranchTreeLayout.rows(roots: roots, collapsed: [])
        #expect(ChatBranchTreeLayout.collapsibleEntryIds(roots: roots) == ["r1"])
        let r1 = try! #require(rows.first(where: { $0.entryId == "r1" }))
        #expect(r1.depth == 0)
        #expect(r1.isBranchHead)
        #expect(r1.elbow == ChatBranchTreeElbow(fromColumn: -1, toColumn: 0, active: false))
        #expect(r1.topLines.contains(ChatBranchTreeLine(column: -1, active: false)))
        #expect(r1.bottomLines.contains(ChatBranchTreeLine(column: -1, active: true)))
        let c1 = try! #require(rows.first(where: { $0.entryId == "c1" }))
        #expect(c1.topLines == [
            ChatBranchTreeLine(column: -1, active: true),
            ChatBranchTreeLine(column: 0, active: false),
        ])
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
