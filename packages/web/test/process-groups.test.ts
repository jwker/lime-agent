// @vitest-environment node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { DisplayItem } from "../src/api/chat-types.js";
import {
  countFailedTools,
  deriveChatRows,
  deriveProcessGroups,
  formatDuration,
  normalizeProcessGroups,
  processGroupAriaLabel,
  processGroupStatsText,
  processItemIconKind,
  processItemStatusText,
  processItemSummary,
  processItemTitle,
  summarizeActiveProcessItem,
  summarizeProcessGroup,
  summarizeToolInput,
  type NormalizedProcessGroup,
  type ProcessGroup,
  type ProcessItem,
} from "../src/lib/process-groups.js";

interface ProcessGroupingFixtureCase {
  id: string;
  name: string;
  running: boolean;
  items: DisplayItem[];
  groups: NormalizedProcessGroup[];
}

interface ProcessGroupingFixture {
  version: number;
  cases: ProcessGroupingFixtureCase[];
}

const fixturePath = fileURLToPath(
  new URL(
    "../../../test-fixtures/process-item-grouping/cases.json",
    import.meta.url,
  ),
);
const fixture = JSON.parse(
  readFileSync(fixturePath, "utf8"),
) as ProcessGroupingFixture;

describe("共享过程组行为夹具", () => {
  it("夹具覆盖既定场景且每组字段完整", () => {
    expect(fixture.version).toBe(1);
    expect(fixture.cases.length).toBeGreaterThan(0);
    const ids = new Set<string>();
    for (const item of fixture.cases) {
      expect(item.id).not.toBe("");
      expect(ids.has(item.id)).toBe(false);
      ids.add(item.id);
      expect(item.name).not.toBe("");
      expect(typeof item.running).toBe("boolean");
      expect(Array.isArray(item.items)).toBe(true);
      expect(Array.isArray(item.groups)).toBe(true);
      expect(item.groups.length).toBeGreaterThan(0);
      const itemIds = new Set(item.items.map((entry) => entry.id));
      for (const group of item.groups) {
        expect(Object.keys(group).sort()).toEqual([
          "activeItemId",
          "duration",
          "hasFailure",
          "itemIds",
          "thinkingCount",
          "toolCount",
        ]);
        expect(group.itemIds.length).toBeGreaterThan(0);
        for (const id of group.itemIds) {
          expect(itemIds.has(id)).toBe(true);
        }
      }
    }
    expect(ids).toEqual(
      new Set([
        "interleaved-thinking-and-tools",
        "boundaries-break-groups",
        "single-process-item-group",
        "consecutive-groups",
        "running-tool-active",
        "running-thinking-active",
        "not-running-no-active",
        "failed-tool",
        "timestamps-missing-and-out-of-order",
        "pagination-boundary-merge",
        "duration-rounding-half-tenths",
      ]),
    );
  });

  for (const testCase of fixture.cases) {
    it(`${testCase.id}: ${testCase.name}`, () => {
      const groups = deriveProcessGroups(testCase.items, testCase.running);
      expect(normalizeProcessGroups(groups)).toEqual(testCase.groups);
    });
  }
});

describe("过程组派生", () => {
  const thinking = (id: string, text = ""): ProcessItem => ({
    type: "thinking",
    id,
    text,
  });
  const tool = (
    id: string,
    status: "running" | "completed" | "failed",
    extra: Partial<Extract<ProcessItem, { type: "tool_call" }>> = {},
  ): ProcessItem => ({
    type: "tool_call",
    id,
    name: "bash",
    status,
    ...extra,
  });
  const user = (id: string): DisplayItem => ({
    type: "user_message",
    id,
    text: "问题",
    createdAt: "2026-12-16T10:00:00.000Z",
  });
  const assistant = (id: string): DisplayItem => ({
    type: "assistant_message",
    id,
    text: "回答",
  });

  it("思考和工具调用合并为同一组，非过程项保持独立行与原顺序", () => {
    const items: DisplayItem[] = [
      user("u1"),
      thinking("t1", "分析"),
      tool("tc1", "completed", {
        startedAt: "2026-12-16T10:00:00.000Z",
        endedAt: "2026-12-16T10:00:00.400Z",
      }),
      assistant("a1"),
      thinking("t2"),
    ];

    const rows = deriveChatRows(items, false);
    expect(rows.map((row) => row.kind)).toEqual([
      "item",
      "process_group",
      "item",
      "process_group",
    ]);
    expect(rows.map((row) => row.key)).toEqual([
      "item:u1",
      "process-group:t1",
      "item:a1",
      "process-group:t2",
    ]);
    const firstGroup = rows[1]!;
    expect(firstGroup.kind).toBe("process_group");
    if (firstGroup.kind !== "process_group") return;
    expect(firstGroup.items.map((item) => item.id)).toEqual(["t1", "tc1"]);
    expect(firstGroup.group).toEqual({
      itemIds: ["t1", "tc1"],
      thinkingCount: 1,
      toolCount: 1,
      duration: "0.4s",
      hasFailure: false,
      activeItemId: null,
    });
  });

  it("运行中末尾思考仅在位于已加载列表末尾时作为活跃项", () => {
    const trailing: DisplayItem[] = [
      user("u1"),
      tool("tc1", "completed", {
        startedAt: "2026-12-16T10:00:00.000Z",
        endedAt: "2026-12-16T10:00:00.200Z",
      }),
      thinking("t1"),
    ];
    expect(deriveProcessGroups(trailing, true)[0]!.activeItemId).toBe("t1");

    const interrupted: DisplayItem[] = [
      ...trailing,
      assistant("a1"),
    ];
    expect(deriveProcessGroups(interrupted, true)[0]!.activeItemId).toBeNull();
  });

  it("运行中工具为活跃项，摘要显示工具名与参数摘要", () => {
    const items: DisplayItem[] = [
      user("u1"),
      thinking("t1"),
      tool("tc1", "running", {
        name: "bash",
        input: '{"command":"ls -la"}',
        startedAt: "2026-12-16T10:00:00.000Z",
      }),
    ];
    const groups = deriveProcessGroups(items, true);
    expect(groups[0]!.activeItemId).toBe("tc1");
    expect(groups[0]!.duration).toBeNull();
    const row = deriveChatRows(items, true)[1]!;
    if (row.kind !== "process_group") throw new Error("expected process group");
    const parts = summarizeProcessGroup(row.group, row.items);
    expect(parts).toEqual({
      thinking: "思考 ×1",
      tools: "工具 ×1",
      duration: null,
      failure: null,
      active: "bash · ls -la 运行中",
    });
    expect(processGroupStatsText(parts)).toBe("思考 ×1 · 工具 ×1");
    expect(processGroupAriaLabel(false, parts)).toBe(
      "展开过程组：过程，思考 ×1，工具 ×1，bash · ls -la 运行中",
    );
  });

  it("失败组摘要包含失败计数与展开状态标签", () => {
    const items: DisplayItem[] = [
      tool("tc1", "failed", {
        startedAt: "2026-12-16T10:00:00.000Z",
        endedAt: "2026-12-16T10:00:00.400Z",
      }),
      tool("tc2", "failed"),
      thinking("t1"),
    ];
    const group = deriveProcessGroups(items, false)[0]!;
    const processItems = items as ProcessItem[];
    const parts = summarizeProcessGroup(group, processItems);
    expect(parts.failure).toBe("2 项失败");
    expect(parts.duration).toBeNull();
    expect(countFailedTools(processItems)).toBe(2);
    expect(processGroupAriaLabel(true, parts)).toBe(
      "收起过程组：过程，思考 ×1，工具 ×2，2 项失败",
    );
  });

  it("活跃思考摘要为正在思考…", () => {
    expect(summarizeActiveProcessItem(thinking("t1"))).toBe("正在思考…");
  });

  it("工具条目展示辅助函数保留等宽摘要与状态耗时", () => {
    const item = tool("tc1", "completed", {
      name: "read",
      input: JSON.stringify({ path: "src/a.ts" }),
      startedAt: "2026-12-16T10:00:00.000Z",
      endedAt: "2026-12-16T10:00:00.400Z",
    });
    expect(processItemTitle(item)).toBe("read");
    expect(processItemSummary(item)).toBe("src/a.ts");
    expect(processItemIconKind(item)).toBe("file");
    expect(processItemStatusText(item)).toBe("完成 0.4s");

    const running = tool("tc2", "running", {
      name: "bash",
      input: '{"command":"ls"}',
    });
    expect(processItemIconKind(running)).toBe("terminal");
    expect(processItemStatusText(running)).toBe("运行中");
    expect(summarizeToolInput('{"unknown":"x"}')).toBe('{"unknown":"x"}');
    expect(summarizeToolInput('{"z":1,"a":2}')).toBe('{"a":2,"z":1}');
    expect(summarizeToolInput('["a","b"]')).toBe('["a","b"]');
    expect(summarizeToolInput('plain\ntext')).toBe("plain");
    expect(summarizeToolInput(undefined)).toBe("");
  });

  it("活跃项参数摘要对未知对象键排序并保留 JSON 数组", () => {
    expect(summarizeActiveProcessItem(tool("tc1", "running", {
      name: "bash",
      input: '{"z":1,"a":2}',
    }))).toBe('bash · {"a":2,"z":1} 运行中');
    expect(summarizeActiveProcessItem(tool("tc2", "running", {
      name: "bash",
      input: '["x","y"]',
    }))).toBe('bash · ["x","y"] 运行中');
  });

  it("耗时保留一位小数时半位四舍五入", () => {
    expect(formatDuration(
      "2026-12-16T10:00:00.000Z",
      "2026-12-16T10:00:00.150Z",
    )).toBe("0.2s");
    expect(formatDuration(
      "2026-12-16T10:00:00.000Z",
      "2026-12-16T10:00:00.250Z",
    )).toBe("0.3s");
    expect(formatDuration(
      "2026-12-16T10:00:00.000Z",
      "2026-12-16T10:00:00.450Z",
    )).toBe("0.5s");
  });

  it("思考条目展示辅助函数使用思考标签与思考过程摘要", () => {
    expect(processItemTitle(thinking("t1"))).toBe("思考");
    expect(processItemSummary(thinking("t1"))).toBe("思考过程");
    expect(processItemIconKind(thinking("t1"))).toBe("spark");
    expect(processItemStatusText(thinking("t1"))).toBe("");
  });

  it("空列表与仅非过程项不产生过程组", () => {
    expect(deriveProcessGroups([], true)).toEqual([]);
    const groups = deriveProcessGroups([user("u1"), assistant("a1")], true);
    expect(groups).toEqual([]);
  });

  it("组对象字段完整且非过程项不被吞并", () => {
    const items: DisplayItem[] = [
      user("u1"),
      thinking("t1"),
      tool("tc1", "failed", {
        startedAt: "2026-12-16T10:00:00.000Z",
        endedAt: "2026-12-16T10:00:01.000Z",
      }),
      assistant("a1"),
    ];
    const group: ProcessGroup = deriveProcessGroups(items, false)[0]!;
    expect(Object.keys(group).sort()).toEqual(
      [
        "activeItemId",
        "duration",
        "hasFailure",
        "itemIds",
        "thinkingCount",
        "toolCount",
      ].sort(),
    );
    expect(normalizeProcessGroups([group])).toEqual([group]);
  });
});

describe("过程组活跃加载指示器", () => {
  it("长工具摘要下 spinner 不被压缩且统计信息保留", () => {
    const stylesheet = readFileSync(
      fileURLToPath(new URL("../src/styles.css", import.meta.url)),
      "utf8",
    );
    const rule = (selector: string): string => {
      const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const match = stylesheet.match(
        new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`),
      );
      if (match?.[1] === undefined) {
        throw new Error(`缺少 CSS 规则: ${selector}`);
      }
      return match[1];
    };
    expect(rule(".spinner")).toMatch(/\bflex:\s*none;/);
    expect(rule(".process-group-stats")).toMatch(/\bflex:\s*none;/);
  });
});
