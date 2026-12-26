import { describe, expect, it } from "vitest";
import type { ChatTreeNode } from "../src/api/chat-types.js";
import {
  buildBranchTreeRows,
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

describe("分支树布局模型", () => {
  it("按紧凑主干规则分配层级，不逐条缩进单链", () => {
    const rows = buildBranchTreeRows(branchingRoots(), new Set());
    expect(rows.map((row) => row.entryId)).toEqual([
      "u1",
      "a1",
      "u2",
      "a2a",
      "u3",
      "a3",
    ]);
    expect(rows.map((row) => row.depth)).toEqual([0, 0, 1, 1, 1, 1]);
    expect(rows.find((row) => row.entryId === "u1")).toMatchObject({
      isBranchHead: false,
      isCollapsed: false,
    });
    expect(rows.find((row) => row.entryId === "u2")?.isBranchHead).toBe(true);
    expect(rows.find((row) => row.entryId === "u3")?.isBranchHead).toBe(true);
  });

  it("为活动路径与非活动分支生成连接线与颜色状态", () => {
    const rows = buildBranchTreeRows(branchingRoots(), new Set());
    const byId = new Map(rows.map((row) => [row.entryId, row]));

    expect(byId.get("u1")).toMatchObject({
      topLines: [],
      bottomLines: [{ column: 0, active: true }],
    });

    expect(byId.get("a1")).toMatchObject({
      topLines: [{ column: 0, active: true }],
      bottomLines: [{ column: 0, active: false }],
    });

    const u2 = byId.get("u2")!;
    expect(u2.elbow).toEqual({ fromColumn: 0, toColumn: 1, active: false });
    expect(u2.topLines).toContainEqual({ column: 0, active: false });
    expect(u2.bottomLines).toContainEqual({ column: 0, active: true });
    expect(u2.bottomLines).toContainEqual({ column: 1, active: false });

    const a2a = byId.get("a2a")!;
    expect(a2a.topLines).toEqual([
      { column: 0, active: true },
      { column: 1, active: false },
    ]);
    expect(a2a.bottomLines).toEqual([{ column: 0, active: true }]);

    const u3 = byId.get("u3")!;
    expect(u3.elbow).toEqual({ fromColumn: 0, toColumn: 1, active: true });
    expect(u3.topLines).toEqual([{ column: 0, active: true }]);
    expect(u3.bottomLines).toEqual([{ column: 1, active: true }]);

    const a3 = byId.get("a3")!;
    expect(a3.topLines).toEqual([{ column: 1, active: true }]);
    expect(a3.bottomLines).toEqual([]);
  });

  it("折叠分支头隐藏后代、显示隐藏数量并清理悬空连接线", () => {
    const roots = branchingRoots();
    expect([...collectCollapsibleEntryIds(roots)]).toEqual(["u2", "u3"]);

    const rows = buildBranchTreeRows(roots, new Set(["u2"]));
    expect(rows.map((row) => row.entryId)).toEqual([
      "u1",
      "a1",
      "u2",
      "u3",
      "a3",
    ]);
    const u2 = rows.find((row) => row.entryId === "u2")!;
    expect(u2).toMatchObject({
      isCollapsed: true,
      hiddenCount: 1,
      bottomLines: [{ column: 0, active: true }],
    });
    expect(u2.bottomLines.some((line) => line.column === 1)).toBe(false);
    expect(rows.find((row) => row.entryId === "a2a")).toBeUndefined();

    expect(
      [...pruneCollapsedEntryIds(roots, new Set(["u1", "u2", "missing"]))],
    ).toEqual(["u2"]);
  });

  it("多根节点按分支关系绘制根分支连接线", () => {
    const roots = [
      user("r1", "第一根", { isActive: false }, [assistant("c1", "回答一")]),
      user("r2", "第二根", { isActive: true, isCurrent: true }),
    ];
    const rows = buildBranchTreeRows(roots, new Set());
    expect([...collectCollapsibleEntryIds(roots)]).toEqual(["r1"]);
    const r1 = rows.find((row) => row.entryId === "r1")!;
    expect(r1).toMatchObject({
      depth: 0,
      isBranchHead: true,
      elbow: { fromColumn: -1, toColumn: 0, active: false },
    });
    expect(r1.topLines).toContainEqual({ column: -1, active: false });
    expect(r1.bottomLines).toContainEqual({ column: -1, active: true });
    const c1 = rows.find((row) => row.entryId === "c1")!;
    expect(c1.topLines).toEqual([
      { column: -1, active: true },
      { column: 0, active: false },
    ]);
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
