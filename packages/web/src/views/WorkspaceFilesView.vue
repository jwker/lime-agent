<script setup lang="ts">
import { computed, reactive, ref, watch } from "vue";
import { RouterLink, useRoute } from "vue-router";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  AgentDetailResponse,
  WorkspaceEntry,
  WorkspaceTreeResponse,
} from "../api/types.js";
import NoticeWarn from "../components/NoticeWarn.vue";

type LoadStatus = "loading" | "loaded" | "error";

interface DirectoryState {
  status: LoadStatus;
  entries: WorkspaceEntry[];
  error: ErrorDescription | null;
}

type TreeRow =
  | { kind: "entry"; entry: WorkspaceEntry; depth: number }
  | {
      kind: "status";
      state: "loading" | "empty" | "error";
      path: string;
      depth: number;
      error?: ErrorDescription;
    };

const route = useRoute();

const agentId = computed(() => {
  const raw = route.params.id;
  return Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
});

const agent = ref<{ id: string; name: string } | null>(null);
const agentStatus = ref<LoadStatus>("loading");
const agentError = ref<ErrorDescription | null>(null);

const directories = reactive(new Map<string, DirectoryState>());
const expanded = reactive(new Set<string>());
const selectedPath = ref<string | null>(null);
const treeOpen = ref(false);

let loadGeneration = 0;
let directoryGeneration = 0;

const rootState = computed(() => directories.get(""));
const workspaceEmpty = computed(
  () =>
    rootState.value?.status === "loaded" &&
    rootState.value.entries.length === 0,
);
const selectedEntry = computed<WorkspaceEntry | null>(() => {
  const path = selectedPath.value;
  if (path === null) return null;
  for (const entry of collectEntries()) {
    if (entry.path === path) return entry;
  }
  return null;
});

const rows = computed<TreeRow[]>(() => {
  const result: TreeRow[] = [];
  const root = directories.get("");
  if (root === undefined || root.status !== "loaded") return result;

  const walk = (entries: WorkspaceEntry[], depth: number): void => {
    for (const entry of entries) {
      result.push({ kind: "entry", entry, depth });
      if (entry.type !== "directory" || !expanded.has(entry.path)) continue;
      const state = directories.get(entry.path);
      if (state === undefined || state.status === "loading") {
        result.push({ kind: "status", state: "loading", path: entry.path, depth: depth + 1 });
      } else if (state.status === "error") {
        result.push({
          kind: "status",
          state: "error",
          path: entry.path,
          depth: depth + 1,
          ...(state.error === null ? {} : { error: state.error }),
        });
      } else if (state.entries.length === 0) {
        result.push({ kind: "status", state: "empty", path: entry.path, depth: depth + 1 });
      } else {
        walk(state.entries, depth + 1);
      }
    }
  };
  walk(root.entries, 0);
  return result;
});

const currentPathLabel = computed(
  () => selectedPath.value ?? "未选择文件",
);

function rowKey(row: TreeRow): string {
  return row.kind === "entry"
    ? `entry:${row.entry.path}`
    : `status:${row.path}:${row.state}`;
}

function collectEntries(): WorkspaceEntry[] {
  const all: WorkspaceEntry[] = [];
  for (const state of directories.values()) {
    all.push(...state.entries);
  }
  return all;
}

function treeUrl(path: string): string {
  const base = `/api/agents/${encodeURIComponent(agentId.value)}/workspace/tree`;
  return path.length === 0 ? base : `${base}?path=${encodeURIComponent(path)}`;
}

async function loadAgent(): Promise<void> {
  const id = agentId.value;
  const seq = ++loadGeneration;
  agentStatus.value = "loading";
  agentError.value = null;
  try {
    const response = await apiRequest<AgentDetailResponse>(
      `/api/agents/${encodeURIComponent(id)}`,
    );
    if (seq !== loadGeneration) return;
    agent.value = { id: response.agent.config.id, name: response.agent.config.name };
    agentStatus.value = "loaded";
    await loadDirectory("");
  } catch (caught) {
    if (seq !== loadGeneration) return;
    agent.value = null;
    agentError.value = describeError(caught, "无法加载 Agent 详情。");
    agentStatus.value = "error";
  }
}

async function loadDirectory(path: string): Promise<void> {
  if (directories.get(path)?.status === "loading") return;
  const seq = directoryGeneration;
  directories.set(path, { status: "loading", entries: [], error: null });
  try {
    const response = await apiRequest<WorkspaceTreeResponse>(treeUrl(path));
    if (seq !== directoryGeneration) return;
    directories.set(path, {
      status: "loaded",
      entries: response.entries,
      error: null,
    });
  } catch (caught) {
    if (seq !== directoryGeneration) return;
    directories.set(path, {
      status: "error",
      entries: [],
      error: describeError(caught, "目录加载失败。"),
    });
  }
}

function toggleDirectory(entry: WorkspaceEntry): void {
  if (expanded.has(entry.path)) {
    expanded.delete(entry.path);
    return;
  }
  expanded.add(entry.path);
  const state = directories.get(entry.path);
  if (state === undefined) {
    void loadDirectory(entry.path);
  }
}

function retryDirectory(path: string): void {
  void loadDirectory(path);
}

function selectFile(entry: WorkspaceEntry): void {
  selectedPath.value = entry.path;
  treeOpen.value = false;
}

function resetState(): void {
  directoryGeneration += 1;
  directories.clear();
  expanded.clear();
  selectedPath.value = null;
  treeOpen.value = false;
}

function retryAll(): void {
  resetState();
  void loadAgent();
}

watch(
  agentId,
  () => {
    if (agentId.value.length === 0) return;
    resetState();
    void loadAgent();
  },
  { immediate: true },
);
</script>

<template>
  <div class="files-page" data-files-page>
    <main class="files-shell">
      <header class="files-toolbar">
        <button
          class="btn btn-sm files-dir-toggle"
          type="button"
          data-toggle-tree
          :aria-expanded="treeOpen ? 'true' : 'false'"
          @click="treeOpen = !treeOpen"
        >
          目录
        </button>
        <span class="files-agent-name" data-files-agent-name>
          {{ agent?.name ?? agentId }}
        </span>
        <span class="files-current-path mono" data-current-path>
          {{ currentPathLabel }}
        </span>
      </header>

      <div v-if="agentStatus === 'error'" class="files-agent-error">
        <NoticeWarn :message="agentError?.message ?? '无法加载 Agent 详情。'" />
        <p v-if="agentError?.hint" class="page-hint">{{ agentError.hint }}</p>
        <div class="detail-actions">
          <button
            class="btn"
            type="button"
            data-retry-agent
            @click="retryAll"
          >
            重试
          </button>
          <RouterLink class="btn btn-ghost" to="/">返回列表</RouterLink>
        </div>
      </div>

      <div v-else class="files-body">
        <div
          v-if="treeOpen"
          class="files-tree-backdrop"
          data-tree-backdrop
          @click="treeOpen = false"
        ></div>

        <aside
          class="files-tree"
          :class="{ 'is-open': treeOpen }"
          data-tree-panel
          aria-label="workspace 目录"
        >
          <div class="files-tree-head">
            <span class="files-tree-title">目录</span>
            <button
              class="btn btn-ghost btn-sm files-tree-close"
              type="button"
              aria-label="关闭目录"
              data-close-tree
              @click="treeOpen = false"
            >
              ×
            </button>
          </div>

          <div class="files-tree-list">
            <div v-if="agentStatus === 'loading'" class="files-tree-status" role="status">
              正在加载…
            </div>

            <div
              v-else-if="rootState?.status === 'loading' || rootState === undefined"
              class="files-tree-status"
              role="status"
            >
              正在加载目录…
            </div>

            <div
              v-else-if="rootState.status === 'error'"
              class="files-tree-status is-error"
              data-tree-error
            >
              <p>{{ rootState.error?.message ?? "目录加载失败。" }}</p>
              <button
                class="btn btn-sm"
                type="button"
                data-retry-tree
                @click="retryDirectory('')"
              >
                重试
              </button>
            </div>

            <div
              v-else-if="workspaceEmpty"
              class="files-tree-empty"
              data-empty-tree
            >
              <p>目录为空</p>
              <p class="files-tree-hint">
                让 Agent 在对话中生成文件后，这里会显示 workspace 目录的内容。
              </p>
            </div>

            <template v-else>
              <template v-for="row in rows" :key="rowKey(row)">
                <button
                  v-if="row.kind === 'entry'"
                  class="files-tree-row"
                  :class="{
                    'is-dir': row.entry.type === 'directory',
                    'is-selected':
                      row.entry.type === 'file' &&
                      row.entry.path === selectedPath,
                  }"
                  type="button"
                  :style="{ paddingLeft: `${8 + row.depth * 14}px` }"
                  v-bind="
                    row.entry.type === 'directory'
                      ? { 'data-tree-dir': row.entry.path }
                      : { 'data-tree-file': row.entry.path }
                  "
                  @click="
                    row.entry.type === 'directory'
                      ? toggleDirectory(row.entry)
                      : selectFile(row.entry)
                  "
                >
                  <span class="files-tree-caret" aria-hidden="true">{{
                    row.entry.type === "directory"
                      ? expanded.has(row.entry.path)
                        ? "▾"
                        : "▸"
                      : ""
                  }}</span>
                  <span class="files-tree-name">{{ row.entry.name }}</span>
                </button>
                <div
                  v-else
                  class="files-tree-status"
                  :class="{ 'is-error': row.state === 'error' }"
                  :data-tree-status="row.state"
                  :style="{ paddingLeft: `${8 + row.depth * 14}px` }"
                >
                  <template v-if="row.state === 'loading'">加载中…</template>
                  <template v-else-if="row.state === 'empty'">空目录</template>
                  <template v-else>
                    <span>{{ row.error?.message ?? "目录加载失败。" }}</span>
                    <button
                      class="btn btn-sm"
                      type="button"
                      :data-retry-dir="row.path"
                      @click="retryDirectory(row.path)"
                    >
                      重试
                    </button>
                  </template>
                </div>
              </template>
            </template>
          </div>
        </aside>

        <section class="files-preview" data-preview>
          <div v-if="selectedEntry" class="files-preview-placeholder">
            <p class="files-preview-name">{{ selectedEntry.name }}</p>
            <p class="files-preview-path mono">{{ selectedEntry.path }}</p>
          </div>
          <div v-else class="files-preview-placeholder">
            <p>从左侧目录树选择文件查看预览。</p>
            <p v-if="workspaceEmpty" class="files-tree-hint">
              workspace 目录为空，让 Agent 在对话中生成文件后再来查看。
            </p>
          </div>
        </section>
      </div>
    </main>
  </div>
</template>
