<script setup lang="ts">
import { computed } from "vue";
import {
  processItemIconKind,
  processItemStatusText,
  processItemSummary,
  processItemTitle,
  type ProcessItem,
} from "../lib/process-groups.js";

const props = defineProps<{
  item: ProcessItem;
}>();

const statusClass = computed(() => {
  if (props.item.type !== "tool_call") return "";
  if (props.item.status === "running") return "is-running";
  if (props.item.status === "failed") return "is-failed";
  return "is-done";
});

const item = computed(() => props.item);
const iconKind = computed(() => processItemIconKind(item.value));
const title = computed(() => processItemTitle(item.value));
const summaryText = computed(() => processItemSummary(item.value));
const statusText = computed(() => processItemStatusText(item.value));
const summaryAriaLabel = computed(() => {
  if (props.item.type === "thinking") return "思考内容";
  return [`${title.value}`, summaryText.value, statusText.value]
    .filter((part) => part.length > 0)
    .join("，");
});
</script>

<template>
  <details
    class="process-item"
    :class="statusClass"
    :data-process-item="item.id"
    :data-tool-status="item.type === 'tool_call' ? item.status : undefined"
  >
    <summary class="process-summary" :aria-label="summaryAriaLabel">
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
      <span class="process-name">{{ title }}</span>
      <span
        class="process-meta"
        :class="{ mono: item.type === 'tool_call' }"
        >{{ summaryText }}</span
      >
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
