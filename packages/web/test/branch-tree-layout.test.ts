import { describe, expect, it } from "vitest";
import type { ChatTreeNode } from "../src/api/chat-types.js";
import {
  buildBranchTreeGraph,
  collectCollapsibleEntryIds,
  pruneCollapsedEntryIds,
  splitBranchNodeText,
} from "../src/lib/branch-tree-layout.js";

function user(
  entryId: string,
  text: string,
  flags: Partial<ChatTreeNode> = {},
  children: ChatTreeNode[] = [],
): ChatTreeNode {
  return {
    entryId,
    kind: "user_message",
    text,
    createdAt: "2026-12-15T09:30:00.000Z",
    isActive: false,
    isCurrent: false,
    children,
    ...flags,
  };
}

function assistant(
  entryId: string,
  text: string,
  flags: Partial<ChatTreeNode> = {},
  children: ChatTreeNode[] = [],
): ChatTreeNode {
  return {
    entryId,
    kind: "assistant_message",
    text,
    createdAt: "2026-12-15T09:30:01.000Z",
    isActive: false,
    isCurrent: false,
    children,
    ...flags,
  };
}

function branchingRoots(): ChatTreeNode[] {
  return [
    user(
      "u1",
      "第一个问题",
      { isActive: true },
      [
        assistant(
          "a1",
          "第一段回答",
          { isActive: true },
          [
            user(
              "u2",
              "第二个问题",
              {},
              [assistant("a2a", "第二条分支回答", {})],
            ),
            user(
              "u3",
              "换个问法",
              { isActive: true },
              [assistant("a3", "第三条分支回答", { isActive: true, isCurrent: true })],
            ),
          ],
        ),
      ],
    ),
  ];
}

describe("分支树泳道图模型", () => {
  it("按主分支继续当前泳道、侧分支分配新泳道", () => {
    const graph = buildBranchTreeGraph(branchingRoots(), new Set());
    expect(graph.rows.map((row) => [row.entryId, row.lane])).toEqual([
      ["u1", 0],
      ["a1", 0],
      ["u2", 0],
      ["a2a", 0],
      ["u3", 1],
      ["a3", 1],
    ]);
    expect(graph.maxLane).toBe(1);
    expect(graph.rows.map((row) => row.isBranchHead)).toEqual([
      false,
      false,
      true,
      false,
      true,
      false,
    ]);
    expect(graph.edges).toEqual([
      { id: "u1->a1", fromRowId: "u1", toRowId: "a1", fromLane: 0, toLane: 0, active: true },
      { id: "a1->u2", fromRowId: "a1", toRowId: "u2", fromLane: 0, toLane: 0, active: false },
      { id: "a1->u3", fromRowId: "a1", toRowId: "u3", fromLane: 0, toLane: 1, active: true },
      { id: "u2->a2a", fromRowId: "u2", toRowId: "a2a", fromLane: 0, toLane: 0, active: false },
      { id: "u3->a3", fromRowId: "u3", toRowId: "a3", fromLane: 1, toLane: 1, active: true },
    ]);
  });

  it("嵌套分支会避开已被其他分支占用的泳道", () => {
    const roots = [
      user("r", "根", { isActive: true }, [
        assistant("a", "回答", { isActive: true }, [
          user("main", "主干", { isActive: true }, [
            assistant("main-a", "主干回答", { isActive: true }, [
              user("main-next", "主干继续", { isActive: true, isCurrent: true }),
              user("side-inner", "内层分支", {}, [
                assistant("inner-child", "内层回答"),
              ]),
            ]),
          ]),
          user("side-outer", "外层分支", {}, [
            assistant("side-child", "外层回答"),
          ]),
        ]),
      ]),
    ];

    const graph = buildBranchTreeGraph(roots, new Set());
    expect(graph.rows.map((row) => [row.entryId, row.lane])).toEqual([
      ["r", 0],
      ["a", 0],
      ["main", 0],
      ["main-a", 0],
      ["main-next", 0],
      ["side-inner", 2],
      ["inner-child", 2],
      ["side-outer", 1],
      ["side-child", 1],
    ]);
    expect(graph.maxLane).toBe(2);
    expect(
      graph.edges.find((edge) => edge.toRowId === "side-inner"),
    ).toMatchObject({ fromLane: 0, toLane: 2, active: false });
  });

  it("折叠分支头隐藏后代、显示隐藏数量并移除相关连线", () => {
    const roots = branchingRoots();
    expect([...collectCollapsibleEntryIds(roots)]).toEqual(["u2", "u3"]);

    const collapsed = buildBranchTreeGraph(roots, new Set(["u2"]));
    expect(collapsed.rows.map((row) => row.entryId)).toEqual([
      "u1",
      "a1",
      "u2",
      "u3",
      "a3",
    ]);
    const u2 = collapsed.rows.find((row) => row.entryId === "u2")!;
    expect(u2).toMatchObject({ isCollapsed: true, hiddenCount: 1 });
    expect(collapsed.edges.some((edge) => edge.toRowId === "a2a")).toBe(false);

    expect(
      [...pruneCollapsedEntryIds(roots, new Set(["u1", "u2", "missing"]))],
    ).toEqual(["u2"]);
  });

  it("多根节点分配独立泳道", () => {
    const roots = [
      user("r1", "第一根", { isActive: false }, [assistant("c1", "回答一")]),
      user("r2", "第二根", { isActive: true, isCurrent: true }),
    ];
    const graph = buildBranchTreeGraph(roots, new Set());
    expect(graph.rows.map((row) => [row.entryId, row.lane])).toEqual([
      ["r1", 0],
      ["c1", 0],
      ["r2", 1],
    ]);
    expect(graph.maxLane).toBe(1);
    expect(graph.edges.map((edge) => edge.id)).toEqual(["r1->c1"]);
  });

  it("从节点文本中拆出标题与最多两行摘要", () => {
    const explicit = assistant("a", "摘要内容", { title: "标题" });
    expect(splitBranchNodeText(explicit)).toEqual({
      title: "标题",
      preview: "摘要内容",
    });
    expect(
      splitBranchNodeText(assistant("a", "第一行\n第二行\n第三行")),
    ).toEqual({
      title: "第一行",
      preview: "第二行\n第三行",
    });
    expect(
      splitBranchNodeText(assistant("a", "第一句。第二句继续说明。")),
    ).toEqual({
      title: "第一句。",
      preview: "第二句继续说明。",
    });
    expect(splitBranchNodeText(user("u", "短消息"))).toEqual({
      title: "短消息",
      preview: null,
    });
  });
});
