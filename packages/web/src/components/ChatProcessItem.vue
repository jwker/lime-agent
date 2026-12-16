<script setup lang="ts">
import { computed } from "vue";
import type { DisplayItem } from "../api/chat-types.js";

type ThinkingItem = Extract<DisplayItem, { type: "thinking" }>;
type ToolCallItem = Extract<DisplayItem, { type: "tool_call" }>;

const props = defineProps<{
  item: ThinkingItem | ToolCallItem;
}>();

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

const statusClass = computed(() => {
  if (props.item.type !== "tool_call") return "";
  if (props.item.status === "running") return "is-running";
  if (props.item.status === "failed") return "is-failed";
  return "is-done";
});

const iconKind = computed(() => {
  if (props.item.type === "thinking") return "spark";
  return FILE_TOOLS.has(props.item.name.toLowerCase()) ? "file" : "terminal";
});

const summaryText = computed(() => {
  if (props.item.type === "thinking") return "思考过程";
  return summarizeToolInput(props.item.input);
});

const statusText = computed(() => {
  if (props.item.type !== "tool_call") return "";
  const label =
    props.item.status === "running"
      ? "运行中"
      : props.item.status === "failed"
        ? "失败"
        : "完成";
  const duration = formatDuration(props.item.startedAt, props.item.endedAt);
  return duration === undefined ? label : `${label} ${duration}`;
});

function summarizeToolInput(input: string | undefined): string {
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
    return compactLine(JSON.stringify(parsed));
  }
  if (parsed !== undefined && parsed !== null) return compactLine(String(parsed));
  if (parsed === null) return "null";
  return compactLine(trimmed);
}

function compactLine(text: string): string {
  return (
    text.split(/\r?\n/).find((line) => line.trim().length > 0)?.trim() ?? ""
  );
}

function formatDuration(
  startedAt: string | undefined,
  endedAt: string | undefined,
): string | undefined {
  if (startedAt === undefined || endedAt === undefined) return undefined;
  const start = Date.parse(startedAt);
  const end = Date.parse(endedAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) {
    return undefined;
  }
  return `${((end - start) / 1000).toFixed(1)}s`;
}
</script>

<template>
  <details
    class="process-item"
    :class="statusClass"
    :data-process-item="item.id"
    :data-tool-status="item.type === 'tool_call' ? item.status : undefined"
  >
    <summary class="process-summary">
      <svg
        class="process-chevron"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
      <svg
        class="process-kind"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path
          v-if="iconKind === 'spark'"
          d="M12 5l1.6 5.4L19 12l-5.4 1.6L12 19l-1.6-5.4L5 12l5.4-1.6z"
        />
        <template v-else-if="iconKind === 'file'">
          <path d="M7 3h7l4 4v14H7z" />
          <path d="M14 3v4h4" />
        </template>
        <template v-else>
          <path d="M5 7l5 5-5 5M12 17h7" />
        </template>
      </svg>
      <span class="process-name">{{ item.type === "thinking" ? "思考" : item.name }}</span>
      <span class="process-meta" :class="{ mono: item.type === 'tool_call' }">{{ summaryText }}</span>
      <span
        v-if="item.type === 'tool_call'"
        class="process-status"
        :class="statusClass"
      >
        <i v-if="item.status === 'running'" class="spinner" aria-hidden="true"></i>
        <svg
          v-else-if="item.status === 'failed'"
          class="icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M12 4l9 16H3z" />
          <path d="M12 10v4M12 17.2v.3" />
        </svg>
        <svg
          v-else
          class="icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="M5 12.5l4.5 4.5L19 7" />
        </svg>
        {{ statusText }}
      </span>
    </summary>
    <div
      v-if="item.type === 'thinking'"
      class="process-body thinking-body"
    >{{ item.text }}</div>
    <div v-else class="process-body">
      <div v-if="item.input !== undefined" class="io-block">
        <span class="io-label">输入</span>
        <pre data-tool-input>{{ item.input }}</pre>
      </div>
      <div v-if="item.output !== undefined" class="io-block">
        <span class="io-label">{{ item.status === "failed" ? "错误" : "输出" }}</span>
        <pre data-tool-output>{{ item.output }}</pre>
      </div>
    </div>
  </details>
</template>
