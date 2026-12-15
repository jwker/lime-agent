<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from "vue";
import { RouterLink } from "vue-router";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  AgentDetailResponse,
  AgentListResponse,
  AgentSummary,
} from "../api/types.js";
import AgentAvatar from "../components/AgentAvatar.vue";
import AppTopbar from "../components/AppTopbar.vue";
import ArchiveAgentDialog from "../components/ArchiveAgentDialog.vue";
import CopyAgentDialog from "../components/CopyAgentDialog.vue";
import NoticeWarn from "../components/NoticeWarn.vue";
import { useCopyArchiveActions } from "../composables/useCopyArchiveActions.js";

const agents = ref<AgentSummary[]>([]);
const status = ref<"loading" | "ready" | "error">("loading");
const error = ref<ErrorDescription | null>(null);
const keyword = ref("");
const searchInput = ref<HTMLInputElement | null>(null);
const syncingId = ref<string | null>(null);
const actionError = ref<ErrorDescription | null>(null);
const actionMessage = ref("");
let requestSeq = 0;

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

function onKeydown(event: KeyboardEvent): void {
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    searchInput.value?.focus();
  }
}

onMounted(() => {
  window.addEventListener("keydown", onKeydown);
  void load();
});

onUnmounted(() => {
  requestSeq += 1;
  window.removeEventListener("keydown", onKeydown);
});
</script>

<template>
  <div class="list-page">
    <AppTopbar>
      <div class="search">
        <svg
          width="16"
          height="16"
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
      <template #actions>
        <RouterLink class="btn btn-primary" to="/agents/new">
          新建 Agent
        </RouterLink>
      </template>
    </AppTopbar>

    <main class="launcher">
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
          <RouterLink class="btn btn-primary" to="/agents/new">
            新建 Agent
          </RouterLink>
        </div>

        <section v-else class="group">
          <header class="group-head">
            <h2>全部 Agent</h2>
            <span class="mono faint">{{ filteredAgents.length }}</span>
          </header>

          <div v-if="filteredAgents.length === 0" class="empty">
            <b>没有匹配的 Agent</b>
            <span>换个关键词，或者清除搜索条件。</span>
            <div>
              <button class="btn" type="button" @click="clearSearch">清除搜索</button>
            </div>
          </div>

          <div v-else class="grid">
            <div v-for="agent in filteredAgents" :key="agent.id" class="cell">
              <RouterLink
                class="cell-main"
                :to="`/agents/${encodeURIComponent(agent.id)}`"
              >
                <AgentAvatar :id="agent.id" :size="72" />
                <span class="cell-name">{{ agent.name }}</span>
                <span class="cell-desc truncate" :title="agent.description">
                  {{ agent.description }}
                </span>
              </RouterLink>
              <div class="cell-actions">
                <button
                  class="btn btn-sm"
                  type="button"
                  data-sync-agent
                  :disabled="syncingId !== null"
                  @click="syncAgent(agent)"
                >
                  {{ syncingId === agent.id ? "同步中…" : "同步" }}
                </button>
                <button
                  class="btn btn-sm"
                  type="button"
                  data-copy-agent
                  :disabled="copying || archiving"
                  @click="openCopy(agent)"
                >
                  复制
                </button>
                <RouterLink
                  class="btn btn-sm btn-ghost"
                  :to="`/agents/${encodeURIComponent(agent.id)}/edit`"
                >
                  编辑
                </RouterLink>
                <button
                  class="btn btn-sm btn-ghost"
                  type="button"
                  data-archive-agent
                  :disabled="copying || archiving"
                  @click="openArchive(agent)"
                >
                  归档
                </button>
              </div>
            </div>
          </div>
        </section>
      </template>
    </main>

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
