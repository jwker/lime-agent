import type { DisplayItem } from "../api/chat-types.js";

export type ThinkingItem = Extract<DisplayItem, { type: "thinking" }>;
export type ToolCallItem = Extract<DisplayItem, { type: "tool_call" }>;
export type ProcessItem = ThinkingItem | ToolCallItem;

export interface NormalizedProcessGroup {
  itemIds: string[];
  thinkingCount: number;
  toolCount: number;
  duration: string | null;
  hasFailure: boolean;
  activeItemId: string | null;
}

export type ProcessGroup = NormalizedProcessGroup;

export interface ProcessGroupSummaryParts {
  thinking: string | null;
  tools: string | null;
  duration: string | null;
  failure: string | null;
  active: string | null;
}

export type ProcessIconKind = "spark" | "file" | "terminal";

export type ChatRow =
  | { kind: "item"; key: string; item: DisplayItem }
  | {
      kind: "process_group";
      key: string;
      group: ProcessGroup;
      items: ProcessItem[];
    };

const SUMMARY_KEYS = [
  "path",
  "file_path",
  "filePath",
  "command",
  "pattern",
  "query",
  "url",
  "description",
  "prompt",
  "target",
];

const FILE_TOOLS = new Set([
  "read",
  "write",
  "edit",
  "ls",
  "list",
  "grep",
  "find",
  "glob",
  "search",
]);

export function isProcessItem(item: DisplayItem): item is ProcessItem {
  return item.type === "thinking" || item.type === "tool_call";
}

function durationRange(
  startedAt: string | undefined,
  endedAt: string | undefined,
): { start: number; end: number } | null {
  if (startedAt === undefined || endedAt === undefined) return null;
  const start = Date.parse(startedAt);
  const end = Date.parse(endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return null;
  }
  return { start, end };
}

function formatDurationMs(durationMs: number): string {
  const tenths = Math.round(durationMs / 100);
  return `${Math.floor(tenths / 10)}.${tenths % 10}s`;
}

export function formatDuration(
  startedAt: string | undefined,
  endedAt: string | undefined,
): string | undefined {
  const range = durationRange(startedAt, endedAt);
  return range === null ? undefined : formatDurationMs(range.end - range.start);
}

function groupDuration(items: ProcessItem[]): string | null {
  let earliestStart = Number.POSITIVE_INFINITY;
  let latestEnd = Number.NEGATIVE_INFINITY;
  let toolCount = 0;
  for (const item of items) {
    if (item.type !== "tool_call") continue;
    toolCount += 1;
    if (item.status === "running") return null;
    const range = durationRange(item.startedAt, item.endedAt);
    if (range === null) return null;
    earliestStart = Math.min(earliestStart, range.start);
    latestEnd = Math.max(latestEnd, range.end);
  }
  if (toolCount === 0) return null;
  return formatDurationMs(latestEnd - earliestStart);
}

function activeItemId(
  items: ProcessItem[],
  running: boolean,
  trailing: boolean,
): string | null {
  if (!running) return null;
  const last = items[items.length - 1];
  if (last === undefined) return null;
  if (last.type === "tool_call" && last.status === "running") return last.id;
  if (last.type === "thinking" && trailing) return last.id;
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]!;
    if (item.type === "tool_call" && item.status === "running") return item.id;
  }
  return null;
}

function buildGroup(
  items: ProcessItem[],
  running: boolean,
  trailing: boolean,
): ProcessGroup {
  let thinkingCount = 0;
  let toolCount = 0;
  let hasFailure = false;
  for (const item of items) {
    if (item.type === "thinking") {
      thinkingCount += 1;
    } else {
      toolCount += 1;
      if (item.status === "failed") hasFailure = true;
    }
  }
  return {
    itemIds: items.map((item) => item.id),
    thinkingCount,
    toolCount,
    duration: groupDuration(items),
    hasFailure,
    activeItemId: activeItemId(items, running, trailing),
  };
}

export function deriveChatRows(
  items: DisplayItem[],
  running: boolean,
): ChatRow[] {
  const rows: ChatRow[] = [];
  let currentGroup: ProcessItem[] = [];

  const flushGroup = (trailing: boolean): void => {
    if (currentGroup.length === 0) return;
    rows.push({
      kind: "process_group",
      key: `process-group:${currentGroup[0]!.id}`,
      group: buildGroup(currentGroup, running, trailing),
      items: currentGroup,
    });
    currentGroup = [];
  };

  for (const item of items) {
    if (isProcessItem(item)) {
      currentGroup.push(item);
      continue;
    }
    flushGroup(false);
    rows.push({ kind: "item", key: `item:${item.id}`, item });
  }
  flushGroup(true);
  return rows;
}

export function deriveProcessGroups(
  items: DisplayItem[],
  running: boolean,
): ProcessGroup[] {
  const groups: ProcessGroup[] = [];
  for (const row of deriveChatRows(items, running)) {
    if (row.kind === "process_group") groups.push(row.group);
  }
  return groups;
}

export function normalizeProcessGroups(
  groups: ProcessGroup[],
): NormalizedProcessGroup[] {
  return groups.map(
    ({
      itemIds,
      thinkingCount,
      toolCount,
      duration,
      hasFailure,
      activeItemId: activeId,
    }) => ({
      itemIds: [...itemIds],
      thinkingCount,
      toolCount,
      duration,
      hasFailure,
      activeItemId: activeId,
    }),
  );
}

export function summarizeToolInput(input: string | undefined): string {
  if (input === undefined) return "";
  const trimmed = input.trim();
  if (trimmed.length === 0) return "";
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return compactLine(trimmed);
  }
  if (typeof parsed === "string") return compactLine(parsed);
  if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
    const record = parsed as Record<string, unknown>;
    for (const key of SUMMARY_KEYS) {
      const value = record[key];
      if (typeof value === "string" && value.trim().length > 0) {
        return compactLine(value);
      }
    }
    return compactLine(canonicalJSON(parsed));
  }
  if (parsed !== undefined && parsed !== null) {
    return compactLine(
      Array.isArray(parsed) ? canonicalJSON(parsed) : String(parsed),
    );
  }
  if (parsed === null) return "null";
  return compactLine(trimmed);
}

function canonicalJSON(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((entry) => canonicalJSON(entry)).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const entries = Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJSON(record[key])}`);
    return `{${entries.join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function compactLine(text: string): string {
  return (
    text.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() ?? ""
  );
}

export function processItemTitle(item: ProcessItem): string {
  return item.type === "thinking" ? "思考" : item.name;
}

export function processItemSummary(item: ProcessItem): string {
  return item.type === "thinking"
    ? "思考过程"
    : summarizeToolInput(item.input);
}

export function processItemIconKind(item: ProcessItem): ProcessIconKind {
  if (item.type === "thinking") return "spark";
  return FILE_TOOLS.has(item.name.toLowerCase()) ? "file" : "terminal";
}

export function processItemStatusLabel(item: ProcessItem): string {
  if (item.type !== "tool_call") return "";
  if (item.status === "running") return "运行中";
  if (item.status === "failed") return "失败";
  return "完成";
}

export function processItemStatusText(item: ProcessItem): string {
  if (item.type !== "tool_call") return "";
  const label = processItemStatusLabel(item);
  const duration = formatDuration(item.startedAt, item.endedAt);
  return duration === undefined ? label : `${label} ${duration}`;
}

export function summarizeActiveProcessItem(item: ProcessItem): string {
  if (item.type === "thinking") return "正在思考…";
  const summary = summarizeToolInput(item.input);
  return summary.length > 0
    ? `${item.name} · ${summary} 运行中`
    : `${item.name} 运行中`;
}

export function countFailedTools(items: ProcessItem[]): number {
  let count = 0;
  for (const item of items) {
    if (item.type === "tool_call" && item.status === "failed") count += 1;
  }
  return count;
}

export function summarizeProcessGroup(
  group: ProcessGroup,
  items: ProcessItem[],
): ProcessGroupSummaryParts {
  const active =
    group.activeItemId === null
      ? undefined
      : items.find((item) => item.id === group.activeItemId);
  const failedCount = countFailedTools(items);
  return {
    thinking: group.thinkingCount > 0 ? `思考 ×${group.thinkingCount}` : null,
    tools: group.toolCount > 0 ? `工具 ×${group.toolCount}` : null,
    duration: group.duration,
    failure:
      group.hasFailure && failedCount > 0 ? `${failedCount} 项失败` : null,
    active: active === undefined ? null : summarizeActiveProcessItem(active),
  };
}

export function processGroupStatsText(
  parts: ProcessGroupSummaryParts,
): string {
  return [parts.thinking, parts.tools, parts.duration]
    .filter((part): part is string => part !== null)
    .join(" · ");
}

export function processGroupAriaLabel(
  expanded: boolean,
  parts: ProcessGroupSummaryParts,
): string {
  const pieces = [
    "过程",
    parts.thinking,
    parts.tools,
    parts.duration,
    parts.failure,
    parts.active,
  ].filter((piece): piece is string => piece !== null);
  return `${expanded ? "收起" : "展开"}过程组：${pieces.join("，")}`;
}
