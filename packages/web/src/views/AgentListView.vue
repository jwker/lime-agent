<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { RouterLink, useRouter } from "vue-router";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  AgentDetailResponse,
  AgentListResponse,
  AgentSummary,
} from "../api/types.js";
import AgentAvatar from "../components/AgentAvatar.vue";
import BrandMark from "../components/BrandMark.vue";
import ArchiveAgentDialog from "../components/ArchiveAgentDialog.vue";
import CopyAgentDialog from "../components/CopyAgentDialog.vue";
import NoticeWarn from "../components/NoticeWarn.vue";
import { useCopyArchiveActions } from "../composables/useCopyArchiveActions.js";
import { clearToken } from "../composables/useToken.js";

const LONG_PRESS_MS = 500;
const LONG_PRESS_MOVE_TOLERANCE = 10;
const CELL_MENU_WIDTH = 168;
const CELL_MENU_HEIGHT = 172;

const router = useRouter();
const agents = ref<AgentSummary[]>([]);
const status = ref<"loading" | "ready" | "error">("loading");
const error = ref<ErrorDescription | null>(null);
const keyword = ref("");
const searchInput = ref<HTMLInputElement | null>(null);
const syncingId = ref<string | null>(null);
const actionError = ref<ErrorDescription | null>(null);
const actionMessage = ref("");
const moreMenuOpen = ref(false);
const moreMenuRef = ref<HTMLElement | null>(null);
const cellMenu = ref<{
  agent: AgentSummary;
  x: number;
  y: number;
} | null>(null);
const cellMenuRef = ref<HTMLElement | null>(null);
let requestSeq = 0;
let longPressTimer: ReturnType<typeof setTimeout> | null = null;
let longPressStart: { x: number; y: number; agent: AgentSummary } | null = null;
let suppressCellClick = false;

const filteredAgents = computed(() => {
  const query = keyword.value.trim().toLowerCase();
  if (query.length === 0) return agents.value;
  return agents.value.filter((agent) =>
    [agent.name, agent.id, agent.description, agent.model].some((value) =>
      value.toLowerCase().includes(query),
    ),
  );
});

async function load(): Promise<void> {
  const seq = ++requestSeq;
  status.value = "loading";
  error.value = null;
  try {
    const response = await apiRequest<AgentListResponse>("/api/agents");
    if (seq !== requestSeq) return;
    agents.value = response.agents;
    status.value = "ready";
  } catch (caught) {
    if (seq !== requestSeq) return;
    error.value = describeError(caught, "无法加载 Agent 列表。");
    status.value = "error";
  }
}

function clearSearch(): void {
  keyword.value = "";
  searchInput.value?.focus();
}

async function syncAgent(agent: AgentSummary): Promise<void> {
  if (syncingId.value !== null) return;
  syncingId.value = agent.id;
  actionError.value = null;
  actionMessage.value = "";
  try {
    await apiRequest<AgentDetailResponse>(
      `/api/agents/${encodeURIComponent(agent.id)}/sync`,
      { method: "POST" },
    );
    await load();
    if (status.value === "ready") {
      actionMessage.value = `已同步 ${agent.name}。`;
    }
  } catch (caught) {
    actionError.value = describeError(caught, "同步失败。");
  } finally {
    syncingId.value = null;
  }
}

const {
  copyTarget,
  copying,
  copyError,
  archiveTarget,
  archiving,
  archiveError,
  openCopy,
  closeCopy,
  submitCopy,
  openArchive,
  closeArchive,
  confirmArchive,
} = useCopyArchiveActions({
  onStart() {
    actionError.value = null;
    actionMessage.value = "";
  },
  async onCopySuccess(copied) {
    await load();
    if (status.value === "ready") {
      actionMessage.value = `已复制为 ${copied.config.name}（${copied.config.id}）。`;
    }
  },
  async onArchiveSuccess(target) {
    await load();
    if (status.value === "ready") {
      actionMessage.value = `已归档 ${target.name}。`;
    }
  },
});

function closeMoreMenu(): void {
  moreMenuOpen.value = false;
}

function closeCellMenu(): void {
  cellMenu.value = null;
}

function closeMenus(): void {
  closeMoreMenu();
  closeCellMenu();
}

function toggleMoreMenu(): void {
  if (moreMenuOpen.value) {
    closeMoreMenu();
    return;
  }
  closeCellMenu();
  moreMenuOpen.value = true;
}

function openCellMenuAt(agent: AgentSummary, x: number, y: number): void {
  closeMoreMenu();
  const maxX = Math.max(8, window.innerWidth - CELL_MENU_WIDTH - 8);
  const maxY = Math.max(8, window.innerHeight - CELL_MENU_HEIGHT - 8);
  cellMenu.value = {
    agent,
    x: Math.min(Math.max(8, x), maxX),
    y: Math.min(Math.max(8, y), maxY),
  };
}

function cancelLongPress(): void {
  if (longPressTimer !== null) {
    clearTimeout(longPressTimer);
    longPressTimer = null;
  }
  longPressStart = null;
}

function onCellPointerDown(event: PointerEvent, agent: AgentSummary): void {
  suppressCellClick = false;
  if (event.pointerType !== "touch" && event.pointerType !== "pen") return;
  cancelLongPress();
  longPressStart = {
    x: event.clientX,
    y: event.clientY,
    agent,
  };
  longPressTimer = setTimeout(() => {
    longPressTimer = null;
    const start = longPressStart;
    if (start === null) return;
    longPressStart = null;
    suppressCellClick = true;
    openCellMenuAt(start.agent, start.x, start.y);
  }, LONG_PRESS_MS);
}

function onCellPointerMove(event: PointerEvent): void {
  if (longPressStart === null) return;
  const distance = Math.hypot(
    event.clientX - longPressStart.x,
    event.clientY - longPressStart.y,
  );
  if (distance > LONG_PRESS_MOVE_TOLERANCE) {
    cancelLongPress();
  }
}

function openCellContextMenu(
  event: MouseEvent,
  agent: AgentSummary,
): void {
  event.preventDefault();
  cancelLongPress();
  suppressCellClick = true;
  openCellMenuAt(agent, event.clientX, event.clientY);
}

function onCellClickCapture(event: MouseEvent): void {
  if (!suppressCellClick) return;
  event.preventDefault();
  event.stopPropagation();
  suppressCellClick = false;
}

function menuSync(agent: AgentSummary): void {
  closeCellMenu();
  void syncAgent(agent);
}

function menuCopy(agent: AgentSummary): void {
  closeCellMenu();
  openCopy(agent);
}

function menuEdit(agent: AgentSummary): void {
  closeCellMenu();
  void router.push(`/agents/${encodeURIComponent(agent.id)}/edit`);
}

function menuArchive(agent: AgentSummary): void {
  closeCellMenu();
  openArchive(agent);
}

function newAgent(): void {
  closeMenus();
  void router.push("/agents/new");
}

async function logout(): Promise<void> {
  closeMenus();
  clearToken();
  await router.replace("/login");
}

function onDocumentPointerDown(event: Event): void {
  const target = event.target;
  if (!(target instanceof Node)) return;
  if (
    moreMenuOpen.value &&
    moreMenuRef.value !== null &&
    !moreMenuRef.value.contains(target)
  ) {
    closeMoreMenu();
  }
  if (
    cellMenu.value !== null &&
    cellMenuRef.value !== null &&
    !cellMenuRef.value.contains(target)
  ) {
    closeCellMenu();
  }
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    closeMenus();
    return;
  }
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchInput.value?.focus();
  }
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown);
  document.addEventListener("pointerdown", onDocumentPointerDown);
  window.addEventListener("scroll", closeMenus, true);
  window.addEventListener("resize", closeMenus);
  void load();
});

onUnmounted(() => {
  requestSeq += 1;
  cancelLongPress();
  window.removeEventListener("keydown", onKeydown);
  document.removeEventListener("pointerdown", onDocumentPointerDown);
  window.removeEventListener("scroll", closeMenus, true);
  window.removeEventListener("resize", closeMenus);
});
</script>

<template>
  <div class="list-page">
    <header class="list-header">
      <BrandMark />
      <span class="spacer"></span>
      <div ref="moreMenuRef" class="list-more">
        <button
          class="btn btn-ghost btn-icon list-more-trigger"
          type="button"
          aria-label="更多操作"
          aria-haspopup="menu"
          :aria-expanded="moreMenuOpen"
          data-agent-menu
          @click="toggleMoreMenu"
        >
          ...
        </button>
        <div
          v-if="moreMenuOpen"
          class="menu is-open list-more-menu"
          role="menu"
          aria-label="页面操作"
        >
          <button
            type="button"
            role="menuitem"
            data-create-agent
            @click="newAgent"
          >
            新建 Agent
          </button>
          <button
            type="button"
            role="menuitem"
            class="menu-danger"
            data-logout
            @click="logout"
          >
            退出登录
          </button>
        </div>
      </div>
    </header>

    <main class="launcher list-main">
      <div class="greeting">
        <h1>我的 Agent</h1>
        <p>选一个 Agent 开始对话，或者新建一个。</p>
      </div>

      <div class="search list-search">
        <svg
          width="22"
          height="22"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <circle cx="11" cy="11" r="6.5" />
          <path d="M16 16l4.5 4.5" />
        </svg>
        <input
          ref="searchInput"
          v-model="keyword"
          class="input"
          type="search"
          placeholder="搜索名称、id、描述或模型"
          aria-label="搜索 Agent"
        />
        <kbd>⌘K</kbd>
      </div>

      <div v-if="status === 'ready' && agents.length > 0" class="section-head">
        <h2>全部 Agent</h2>
        <span>{{ filteredAgents.length }} / {{ agents.length }}</span>
      </div>

      <div v-if="actionError" class="create-error list-action-error" role="alert">
        <NoticeWarn class="list-error" :message="actionError.message" />
        <div v-if="actionError.hint" class="page-hint">{{ actionError.hint }}</div>
      </div>
      <div
        v-if="actionMessage"
        class="page-hint list-action-status"
        role="status"
      >
        {{ actionMessage }}
      </div>

      <div v-if="status === 'loading'" class="empty" role="status">
        <b>正在加载 Agent…</b>
        <span>请稍候。</span>
      </div>

      <div v-else-if="status === 'error'" class="empty">
        <NoticeWarn
          class="list-error"
          :message="error?.message ?? '无法加载 Agent 列表。'"
        />
        <div v-if="error?.hint" class="page-hint">{{ error.hint }}</div>
        <button class="btn" type="button" @click="load">重试</button>
      </div>

      <template v-else>
        <div v-if="agents.length === 0" class="empty">
          <b>还没有 Agent</b>
          <p>
            在终端运行 <span class="mono">lime new &lt;id&gt;</span> 创建第一个 Agent。
          </p>
          <button class="btn btn-primary" type="button" @click="newAgent">
            新建 Agent
          </button>
        </div>

        <div v-else-if="filteredAgents.length === 0" class="empty">
          <b>没有匹配的 Agent</b>
          <span>换个关键词，或者清除搜索条件。</span>
          <div>
            <button class="btn" type="button" @click="clearSearch">清除搜索</button>
          </div>
        </div>

        <div v-else class="grid">
          <div
            v-for="agent in filteredAgents"
            :key="agent.id"
            class="cell"
            @pointerdown="onCellPointerDown($event, agent)"
            @pointermove="onCellPointerMove"
            @pointerup="cancelLongPress"
            @pointercancel="cancelLongPress"
            @pointerleave="cancelLongPress"
            @contextmenu="openCellContextMenu($event, agent)"
            @click.capture="onCellClickCapture"
          >
            <RouterLink
              class="cell-main"
              :to="`/agents/${encodeURIComponent(agent.id)}`"
            >
              <AgentAvatar :id="agent.id" :size="72" />
              <span class="cell-name">{{ agent.name }}</span>
            </RouterLink>
          </div>
        </div>
      </template>
    </main>

    <div
      v-if="cellMenu"
      ref="cellMenuRef"
      class="menu is-open cell-menu"
      role="menu"
      :style="{ left: `${cellMenu.x}px`, top: `${cellMenu.y}px` }"
    >
      <button
        type="button"
        role="menuitem"
        data-sync-agent
        :disabled="syncingId !== null"
        @click="menuSync(cellMenu.agent)"
      >
        {{ syncingId === cellMenu.agent.id ? "同步中…" : "同步" }}
      </button>
      <button
        type="button"
        role="menuitem"
        data-copy-agent
        :disabled="copying || archiving"
        @click="menuCopy(cellMenu.agent)"
      >
        复制
      </button>
      <button
        type="button"
        role="menuitem"
        data-edit-agent
        @click="menuEdit(cellMenu.agent)"
      >
        编辑
      </button>
      <button
        type="button"
        role="menuitem"
        class="menu-danger"
        data-archive-agent
        :disabled="copying || archiving"
        @click="menuArchive(cellMenu.agent)"
      >
        归档
      </button>
    </div>

    <CopyAgentDialog
      :agent="copyTarget"
      :submitting="copying"
      :server-error="copyError"
      @submit="submitCopy"
      @close="closeCopy"
    />
    <ArchiveAgentDialog
      :agent="archiveTarget"
      :submitting="archiving"
      :server-error="archiveError"
      @confirm="confirmArchive"
      @close="closeArchive"
    />
  </div>
</template>
