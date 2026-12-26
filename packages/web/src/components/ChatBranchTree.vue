<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import type {
  ChatLoadStatus,
  ChatTreeNode,
} from "../api/chat-types.js";
import type { ErrorDescription } from "../api/errors.js";
import {
  buildBranchTreeGraph,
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

const LANE_START = 16;
const LANE_STEP = 18;
const LANE_TRAILING_GAP = 22;
const NODE_Y = 16;

const collapsed = ref<Set<string>>(new Set());
const treeContainer = ref<HTMLElement | null>(null);
const graphPaths = ref<
  Array<{ key: string; d: string; active: boolean; lane: number }>
>([]);
const graphHeight = ref(0);
let resizeObserver: ResizeObserver | null = null;

watch(
  () => props.roots,
  (roots) => {
    collapsed.value = pruneCollapsedEntryIds(roots, collapsed.value);
  },
);

const graph = computed(() =>
  buildBranchTreeGraph(props.roots, collapsed.value),
);
const rows = computed(() => graph.value.rows);
const edges = computed(() => graph.value.edges);
const maxLane = computed(() => graph.value.maxLane);
const gutter = computed(
  () => LANE_START + maxLane.value * LANE_STEP + LANE_TRAILING_GAP,
);
const graphStyle = computed(() => ({
  "--gutter": `${gutter.value}px`,
  "--lane-start": `${LANE_START}px`,
  "--lane-step": `${LANE_STEP}px`,
  "--node-y": `${NODE_Y}px`,
}));

function laneX(lane: number): number {
  return LANE_START + lane * LANE_STEP;
}

function buildEdgePath(
  from: { x: number; y: number },
  to: { x: number; y: number },
): string {
  if (Math.abs(from.x - to.x) < 0.5) {
    return `M ${from.x} ${from.y} L ${to.x} ${to.y}`;
  }
  const gap = Math.min(Math.max(to.y - from.y, 12), 26);
  return [
    `M ${from.x} ${from.y}`,
    `C ${from.x} ${from.y + gap * 0.55},`,
    `${to.x} ${from.y + gap * 0.45},`,
    `${to.x} ${from.y + gap}`,
    `L ${to.x} ${to.y}`,
  ].join(" ");
}

function measureEdges(): void {
  const container = treeContainer.value;
  if (container === null) {
    graphPaths.value = [];
    graphHeight.value = 0;
    return;
  }
  const rowElements = new Map<string, HTMLElement>();
  container
    .querySelectorAll<HTMLElement>("[data-branch-row-id]")
    .forEach((element) => {
      const id = element.dataset.branchRowId;
      if (id !== undefined) rowElements.set(id, element);
    });
  const containerRect = container.getBoundingClientRect();
  const positions = new Map<string, { x: number; y: number }>();
  for (const row of rows.value) {
    const element = rowElements.get(row.id);
    if (element === undefined) continue;
    const rect = element.getBoundingClientRect();
    positions.set(row.id, {
      x: laneX(row.lane),
      y: rect.top - containerRect.top + NODE_Y,
    });
  }
  graphPaths.value = edges.value.flatMap((edge) => {
    const from = positions.get(edge.fromRowId);
    const to = positions.get(edge.toRowId);
    if (from === undefined || to === undefined) return [];
    return [{
      key: edge.id,
      d: buildEdgePath(from, to),
      active: edge.active,
      lane: edge.toLane,
    }];
  });
  graphHeight.value =
    container.scrollHeight || container.getBoundingClientRect().height;
}

async function measureAfterRender(): Promise<void> {
  await nextTick();
  measureEdges();
}

watch(
  graph,
  () => {
    void measureAfterRender();
  },
  { flush: "post" },
);

onMounted(() => {
  void measureAfterRender();
  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(() => measureEdges());
    if (treeContainer.value !== null) {
      resizeObserver.observe(treeContainer.value);
    }
  }
  if (typeof window !== "undefined") {
    window.addEventListener("resize", measureEdges);
  }
});

onBeforeUnmount(() => {
  resizeObserver?.disconnect();
  resizeObserver = null;
  if (typeof window !== "undefined") {
    window.removeEventListener("resize", measureEdges);
  }
});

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

function rowStyle(row: BranchTreeDisplayRow): Record<string, string> {
  return {
    "--lane-x": `${laneX(row.lane)}px`,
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
          {{ running ? "当前回复运行中，切换或分支前会先停止回复" : "左侧泳道展示分叉关系，点击节点切换分支或从用户消息切出新会话" }}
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
      <div
        v-else
        ref="treeContainer"
        class="chat-branch-graph"
        :style="graphStyle"
        data-branch-graph
      >
        <svg
          class="chat-branch-edges"
          :width="gutter"
          :height="graphHeight"
          aria-hidden="true"
        >
          <path
            v-for="path in graphPaths"
            :key="path.key"
            class="chat-branch-edge"
            :class="[
              path.active ? 'is-active' : 'is-inactive',
              `is-lane-${Math.min(path.lane, 3)}`,
            ]"
            :d="path.d"
            fill="none"
            stroke-linecap="round"
            stroke-linejoin="round"
            data-branch-edge
          />
        </svg>

        <div class="chat-branch-graph-rows">
          <div
            v-for="row in rows"
            :key="row.id"
            class="chat-branch-graph-row"
            :class="{
              'is-active': row.node.isActive,
              'is-current': row.node.isCurrent,
              'is-process': isProcessLike(row),
              'is-collapsed': row.isCollapsed,
              'is-branch-head': row.isBranchHead,
            }"
            :data-branch-node="row.entryId"
            :data-branch-row-id="row.id"
            :data-branch-kind="row.node.kind"
            :data-branch-lane="row.lane"
            :data-branch-active="row.node.isActive ? 'true' : 'false'"
            :data-branch-current="row.node.isCurrent ? 'true' : 'false'"
            :data-branch-head="row.isBranchHead ? 'true' : undefined"
            :data-branch-collapsed="row.isCollapsed ? 'true' : 'false'"
            :data-branch-hidden-count="row.isCollapsed ? row.hiddenCount : undefined"
            :style="rowStyle(row)"
            @click="selectRow(row)"
          >
            <span
              class="chat-branch-node"
              :class="[
                row.node.kind === 'user_message' ? 'is-user' : 'is-other',
                { 'is-active': row.node.isActive },
              ]"
              aria-hidden="true"
            ></span>

            <div class="chat-branch-row-body">
              <div class="chat-branch-row-top">
                <span
                  class="chat-branch-chevron-slot"
                  :class="{ 'is-collapsed': row.isCollapsed }"
                >
                  <button
                    v-if="row.isBranchHead"
                    class="chat-branch-chevron"
                    type="button"
                    :aria-label="row.isCollapsed ? '展开分支' : '折叠分支'"
                    :aria-expanded="row.isCollapsed ? 'false' : 'true'"
                    :disabled="busy"
                    data-branch-collapse
                    @click.stop="toggleCollapse(row)"
                  >
                    {{ row.isCollapsed ? "▸" : "▾" }}
                  </button>
                </span>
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
    </div>
    <div class="chat-branch-legend" data-branch-legend>
      <span class="chat-branch-legend-item">
        <span class="chat-branch-legend-line is-accent"></span>活动路径
      </span>
      <span class="chat-branch-legend-item">
        <span class="chat-branch-legend-line"></span>其他分支
      </span>
      <span class="chat-branch-legend-item">■ 用户</span>
      <span class="chat-branch-legend-item">□ 助手</span>
      <span class="chat-branch-legend-item">▾/▸ 折叠</span>
    </div>
  </aside>
</template>
