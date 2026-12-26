<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type {
  ChatLoadStatus,
  ChatTreeNode,
} from "../api/chat-types.js";
import type { ErrorDescription } from "../api/errors.js";
import {
  buildBranchTreeRows,
  pruneCollapsedEntryIds,
  splitBranchNodeText,
  type BranchTreeDisplayRow,
} from "../lib/branch-tree-layout.js";
import { formatChatTime } from "../lib/time.js";
import NoticeWarn from "./NoticeWarn.vue";

const props = withDefaults(
  defineProps<{
    roots: ChatTreeNode[];
    status: ChatLoadStatus;
    error: ErrorDescription | null;
    showProcess: boolean;
    busy?: boolean;
    running?: boolean;
  }>(),
  {
    busy: false,
    running: false,
  },
);

const emit = defineEmits<{
  close: [];
  retry: [];
  toggleProcess: [value: boolean];
  select: [entryId: string, isUserMessage: boolean];
  fork: [entryId: string];
}>();

const collapsed = ref<Set<string>>(new Set());

watch(
  () => props.roots,
  (roots) => {
    collapsed.value = pruneCollapsedEntryIds(roots, collapsed.value);
  },
  { deep: false },
);

const rows = computed(() =>
  buildBranchTreeRows(props.roots, collapsed.value),
);

function toggleCollapse(row: BranchTreeDisplayRow): void {
  if (props.busy) return;
  const next = new Set(collapsed.value);
  if (next.has(row.entryId)) {
    next.delete(row.entryId);
  } else {
    next.add(row.entryId);
  }
  collapsed.value = next;
}

function columnX(column: number): number {
  return 26 + column * 24;
}

function nodeX(row: BranchTreeDisplayRow): number {
  return columnX(row.depth);
}

function rowStyle(row: BranchTreeDisplayRow): Record<string, string> {
  const x = nodeX(row);
  return {
    "--node-x": `${x}px`,
    "--row-padding": `${x + 26}px`,
    "--current-gutter": `${x + 12}px`,
  };
}

function rowTime(row: BranchTreeDisplayRow): string | null {
  if (row.node.createdAt === undefined) return null;
  return formatChatTime(row.node.createdAt);
}

function textContent(row: BranchTreeDisplayRow) {
  return splitBranchNodeText(row.node);
}

function isProcessLike(row: BranchTreeDisplayRow): boolean {
  return (
    row.node.kind === "process" ||
    row.node.kind === "branch_summary" ||
    row.node.kind === "compaction"
  );
}

function processGlyph(row: BranchTreeDisplayRow): string {
  switch (row.node.kind) {
    case "branch_summary":
      return "⑂";
    case "compaction":
      return "▤";
    default:
      return row.node.title === "思考" ? "◇" : "⚙";
  }
}

function selectRow(row: BranchTreeDisplayRow): void {
  if (props.busy) return;
  if (row.node.isCurrent && row.node.kind !== "user_message") return;
  emit("select", row.entryId, row.node.kind === "user_message");
}

function forkRow(entryId: string): void {
  if (props.busy) return;
  emit("fork", entryId);
}

function onProcessToggle(event: Event): void {
  emit("toggleProcess", (event.target as HTMLInputElement).checked);
}
</script>

<template>
  <aside class="chat-branch-tree" data-branch-tree aria-label="分支树">
    <div class="chat-branch-head">
      <div>
        <div class="chat-branch-title">分支树</div>
        <div class="chat-branch-subtitle">
          {{ running ? "当前回复运行中，切换或分支前会先停止回复" : "点击节点切换分支，或从用户消息切出新会话" }}
        </div>
      </div>
      <button
        class="btn btn-sm btn-ghost chat-branch-close"
        type="button"
        aria-label="关闭分支树"
        data-close-branch-tree
        @click="emit('close')"
      >
        ×
      </button>
    </div>
    <div class="chat-branch-toolbar">
      <label class="chat-branch-toggle">
        <input
          type="checkbox"
          :checked="showProcess"
          data-branch-process-toggle
          @change="onProcessToggle"
        />
        <span>显示过程项</span>
      </label>
    </div>
    <div class="chat-branch-body">
      <div
        v-if="status === 'loading'"
        class="chat-branch-state"
        role="status"
      >
        正在加载分支树…
      </div>
      <div v-else-if="status === 'error'" class="chat-branch-state">
        <NoticeWarn :message="error?.message ?? '无法加载分支树。'" />
        <p v-if="error?.hint" class="page-hint">{{ error.hint }}</p>
        <button
          class="btn btn-sm"
          type="button"
          data-branch-tree-retry
          @click="emit('retry')"
        >
          重试
        </button>
      </div>
      <div
        v-else-if="rows.length === 0"
        class="chat-branch-state"
        data-branch-tree-empty
      >
        这个会话还没有可切换的分支。
      </div>
      <div v-else class="chat-branch-rows">
        <div
          v-for="row in rows"
          :key="row.entryId"
          class="chat-branch-row-wrap"
          :class="{
            'is-active': row.node.isActive,
            'is-current': row.node.isCurrent,
            'is-process': isProcessLike(row),
            'is-collapsed': row.isCollapsed,
            'is-branch-head': row.isBranchHead,
          }"
          :data-branch-node="row.entryId"
          :data-branch-kind="row.node.kind"
          :data-branch-level="row.depth"
          :data-branch-active="row.node.isActive ? 'true' : 'false'"
          :data-branch-current="row.node.isCurrent ? 'true' : 'false'"
          :data-branch-head="row.isBranchHead ? 'true' : undefined"
          :data-branch-collapsed="row.isCollapsed ? 'true' : 'false'"
          :data-branch-hidden-count="row.isCollapsed ? row.hiddenCount : undefined"
          :title="row.node.isCurrent ? '当前节点' : undefined"
          :style="rowStyle(row)"
          @click="selectRow(row)"
        >
          <span
            v-for="(line, index) in row.topLines"
            :key="`top-${index}`"
            class="chat-branch-line is-top"
            :class="{ 'is-accent': line.active }"
            :style="{ left: `${columnX(line.column)}px` }"
            aria-hidden="true"
          ></span>
          <span
            v-for="(line, index) in row.bottomLines"
            :key="`bottom-${index}`"
            class="chat-branch-line is-bottom"
            :class="{ 'is-accent': line.active }"
            :style="{ left: `${columnX(line.column)}px` }"
            aria-hidden="true"
          ></span>
          <span
            v-if="row.elbow"
            class="chat-branch-line is-horizontal"
            :class="{ 'is-accent': row.elbow.active }"
            :style="{
              left: `${columnX(row.elbow.fromColumn)}px`,
              width: `${columnX(row.elbow.toColumn) - columnX(row.elbow.fromColumn)}px`,
            }"
            aria-hidden="true"
          ></span>

          <span
            class="chat-branch-marker"
            :class="[
              row.node.kind === 'user_message' ? 'is-user' : 'is-other',
              { 'is-accent': row.node.isActive },
            ]"
            :style="{ left: `${nodeX(row) - 4}px` }"
            aria-hidden="true"
          ></span>

          <button
            v-if="row.isBranchHead"
            class="chat-branch-chevron"
            type="button"
            :aria-label="row.isCollapsed ? '展开分支' : '折叠分支'"
            :aria-expanded="row.isCollapsed ? 'false' : 'true'"
            :disabled="busy"
            :style="{ left: `${nodeX(row) + 8}px` }"
            data-branch-collapse
            @click.stop="toggleCollapse(row)"
          >
            <span aria-hidden="true">{{ row.isCollapsed ? "▸" : "▾" }}</span>
          </button>

          <div class="chat-branch-row-content">
            <div class="chat-branch-row-top">
              <button
                class="chat-branch-row-button"
                type="button"
                :disabled="busy"
                :aria-label="`${textContent(row).title}，${row.node.isCurrent ? '当前节点' : row.node.isActive ? '活动分支节点' : '其他分支节点'}`"
                @click.stop="selectRow(row)"
              >
                <template v-if="row.node.kind === 'user_message'">
                  <span class="chat-branch-role is-user">用户</span>
                </template>
                <template v-else-if="row.node.kind === 'assistant_message'">
                  <span class="chat-branch-role is-assistant">助手</span>
                </template>
                <template v-else>
                  <span class="chat-branch-process-glyph" aria-hidden="true">{{
                    processGlyph(row)
                  }}</span>
                </template>
                <span class="chat-branch-node-title">{{ textContent(row).title }}</span>
                <span v-if="row.isCollapsed" class="chat-branch-count">
                  · {{ row.hiddenCount }}
                </span>
              </button>
              <span class="chat-branch-spacer"></span>
              <span v-if="rowTime(row)" class="chat-branch-time">{{
                rowTime(row)
              }}</span>
              <span v-if="row.node.isCurrent" class="chat-branch-current">
                当前
              </span>
              <button
                v-if="row.node.kind === 'user_message'"
                class="chat-branch-fork-btn"
                type="button"
                title="切出新会话"
                aria-label="切出新会话"
                :disabled="busy"
                data-branch-fork
                :data-branch-fork-entry="row.entryId"
                @click.stop="forkRow(row.entryId)"
              >
                <svg
                  width="15"
                  height="15"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="6" cy="5" r="2" />
                  <circle cx="6" cy="19" r="2" />
                  <circle cx="18" cy="12" r="2" />
                  <path d="M6 7v10M8 7c4 0 4 5 8 5" />
                </svg>
              </button>
            </div>
            <div
              v-if="!row.isCollapsed && textContent(row).preview"
              class="chat-branch-preview"
            >
              {{ textContent(row).preview }}
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="chat-branch-legend" data-branch-legend>
      <span class="chat-branch-legend-item">
        <span class="chat-branch-legend-line is-accent"></span>活动路径
      </span>
      <span class="chat-branch-legend-item">
        <span class="chat-branch-legend-line"></span>非活动分支
      </span>
      <span class="chat-branch-legend-item">■ 用户</span>
      <span class="chat-branch-legend-item">□ 助手</span>
      <span class="chat-branch-legend-item">▾/▸ 折叠</span>
    </div>
  </aside>
</template>
