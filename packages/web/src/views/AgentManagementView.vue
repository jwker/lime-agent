<script setup lang="ts">
import { computed, onMounted, onUnmounted, provide, ref } from "vue";
import { RouterLink, RouterView, useRoute } from "vue-router";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type { AgentConfig, AgentListResponse, AgentSummary } from "../api/types.js";
import AgentAvatar from "../components/AgentAvatar.vue";
import AppMoreMenu from "../components/AppMoreMenu.vue";
import { agentShellKey } from "../composables/useAgentShell.js";

const route = useRoute();
const agents = ref<AgentSummary[]>([]);
const status = ref<"loading" | "ready" | "error">("loading");
const error = ref<ErrorDescription | null>(null);
const refreshError = ref<ErrorDescription | null>(null);
let requestSeq = 0;

const currentAgentId = computed(() => {
  const raw = route.params.id;
  return Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
});

const layout = computed<"list" | "content">(() =>
  route.name === "agents-empty" ? "list" : "content",
);

async function load(showLoading = true): Promise<void> {
  const seq = ++requestSeq;
  if (showLoading) {
    status.value = "loading";
    error.value = null;
  } else {
    refreshError.value = null;
  }
  try {
    const response = await apiRequest<AgentListResponse>("/api/agents");
    if (seq !== requestSeq) return;
    agents.value = response.agents;
    status.value = "ready";
    error.value = null;
    refreshError.value = null;
  } catch (caught) {
    if (seq !== requestSeq) return;
    const description = describeError(caught, "无法加载 Agent 列表。");
    if (!showLoading && status.value === "ready") {
      refreshError.value = description;
      return;
    }
    error.value = description;
    status.value = "error";
  }
}

function refreshAgents(): Promise<void> {
  return load(false);
}

function removeAgent(id: string): void {
  agents.value = agents.value.filter((agent) => agent.id !== id);
}

function agentEntryPath(agent: AgentSummary): string {
  const id = encodeURIComponent(agent.id);
  return agent.builtIn === true || agent.readOnly === true
    ? `/agents/${id}/chat`
    : `/agents/${id}`;
}

function updateAgentSummary(config: AgentConfig): void {
  agents.value = agents.value.map((agent) => {
    if (agent.id !== config.id) return agent;
    const { icon: _previousIcon, ...rest } = agent;
    return {
      ...rest,
      name: config.name,
      description: config.description,
      model: config.model,
      ...(config.icon === undefined ? {} : { icon: config.icon }),
    };
  });
}

provide(agentShellKey, {
  refreshAgents,
  removeAgent,
  updateAgentSummary,
});

onMounted(() => {
  void load();
});

onUnmounted(() => {
  requestSeq += 1;
});
</script>

<template>
  <div
    class="agents-page"
    :class="{
      'is-list-page': layout === 'list',
      'is-content-page': layout === 'content',
    }"
    :data-agents-layout="layout"
    data-agent-shell
  >
    <aside
      class="sidebar agents-sidebar"
      data-agents-sidebar
      aria-label="Agent 管理侧栏"
    >
      <div class="sidebar-head agents-sidebar-head">
        <h1 class="sidebar-title">Lime Agent</h1>
      </div>

      <div class="agents-sidebar-actions">
        <RouterLink
          class="btn btn-primary agents-new-agent"
          to="/agents/new"
          data-create-agent
        >
          新建 Agent
        </RouterLink>
        <AppMoreMenu />
      </div>

      <div class="agents-sidebar-list">
        <div
          v-if="refreshError"
          class="agents-sidebar-state is-error"
          role="alert"
        >
          <p class="agents-sidebar-error">{{ refreshError.message }}</p>
          <p v-if="refreshError.hint" class="agents-sidebar-hint">
            {{ refreshError.hint }}
          </p>
          <button
            class="btn btn-sm"
            type="button"
            data-retry-agents
            @click="refreshAgents"
          >
            重试
          </button>
        </div>

        <div
          v-if="status === 'loading'"
          class="agents-sidebar-state"
          role="status"
        >
          正在加载 Agent…
        </div>

        <div
          v-else-if="status === 'error'"
          class="agents-sidebar-state is-error"
        >
          <p class="agents-sidebar-error">
            {{ error?.message ?? "无法加载 Agent 列表。" }}
          </p>
          <p v-if="error?.hint" class="agents-sidebar-hint">{{ error.hint }}</p>
          <button
            class="btn btn-sm"
            type="button"
            data-retry-agents
            @click="load()"
          >
            重试
          </button>
        </div>

        <div v-else-if="agents.length === 0" class="agents-sidebar-state">
          还没有 Agent
        </div>

        <ul v-else-if="status === 'ready'" class="agents-nav-list">
          <li v-for="agent in agents" :key="agent.id">
            <RouterLink
              class="agents-nav-item"
              :class="{ 'is-active': agent.id === currentAgentId }"
              :to="agentEntryPath(agent)"
              :aria-current="agent.id === currentAgentId ? 'page' : undefined"
              :data-agent-nav-id="agent.id"
              :data-built-in-agent="agent.builtIn === true ? 'true' : undefined"
            >
              <AgentAvatar :id="agent.id" :icon="agent.icon" :size="30" />
              <span class="agents-nav-text">
                <span class="agents-nav-name">{{ agent.name }}</span>
                <span class="agents-nav-id mono">{{ agent.id }}</span>
                <span
                  v-if="agent.builtIn === true"
                  class="agents-nav-desc"
                  data-agent-description
                >
                  {{ agent.description }}
                </span>
              </span>
            </RouterLink>
          </li>
        </ul>
      </div>
    </aside>

    <main class="agents-main">
      <RouterView />
    </main>
  </div>
</template>
