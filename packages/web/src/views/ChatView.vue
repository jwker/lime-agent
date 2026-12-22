<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type { AgentConfig, AgentDetailResponse } from "../api/types.js";
import type { ChatSessionSummary } from "../api/chat-types.js";
import { agentFilesPath, isDirectModelAgentId } from "../lib/agent-paths.js";
import AgentAvatar from "../components/AgentAvatar.vue";
import ChatComposer from "../components/ChatComposer.vue";
import ChatMessageList from "../components/ChatMessageList.vue";
import ChatSessionSidebar from "../components/ChatSessionSidebar.vue";
import MobileBackLink from "../components/MobileBackLink.vue";
import NoticeWarn from "../components/NoticeWarn.vue";
import { useChat } from "../composables/useChat.js";

const route = useRoute();
const router = useRouter();

const agent = ref<AgentConfig | null>(null);
const agentStatus = ref<"loading" | "ready" | "error">("loading");
const agentError = ref<ErrorDescription | null>(null);
const agentPanelOpen = ref(false);
const agentPanelRoot = ref<HTMLElement | null>(null);
let agentSeq = 0;
// 新会话发送后路由替换到服务端分配的会话，跳过一次历史重载以免打断当前流。
let pendingStreamSessionId: string | null = null;
// 新会话在 turn_start 返回会话 id 前点击停止时，拿到 id 后立即执行取消。
const pendingStop = ref(false);

const {
  sessions,
  sessionsStatus,
  sessionsError,
  historyItems,
  historyStatus,
  historyError,
  nextCursor,
  earlierStatus,
  earlierError,
  running,
  sending,
  stopping,
  currentSessionId,
  retryableErrorIds,
  loadSessions,
  renameSession,
  loadHistory,
  loadEarlier,
  clearHistory,
  stopTurn,
  sendMessage,
  retryFailedTurn,
  dispose,
} = useChat();

function routeParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

const agentId = computed(() => routeParam(route.params.id));
const sessionId = computed(() => {
  const raw = routeParam(route.params.sessionId);
  return raw.length > 0 ? raw : null;
});
const isNewSession = computed(() => sessionId.value === null);
const isDirectModel = computed(() => isDirectModelAgentId(agentId.value));
const visibleHistoryItems = computed(() =>
  isDirectModel.value
    ? historyItems.value.filter(
        (item) => item.type !== "thinking" && item.type !== "tool_call",
      )
    : historyItems.value,
);

async function loadAgent(id: string): Promise<void> {
  const seq = ++agentSeq;
  agentStatus.value = "loading";
  agentError.value = null;
  agent.value = null;
  if (isDirectModelAgentId(id)) {
    agentStatus.value = "ready";
    return;
  }
  try {
    const response = await apiRequest<AgentDetailResponse>(
      `/api/agents/${encodeURIComponent(id)}`,
    );
    if (seq !== agentSeq) return;
    agent.value = response.agent.config;
    agentStatus.value = "ready";
  } catch (caught) {
    if (seq !== agentSeq) return;
    agent.value = null;
    agentStatus.value = "error";
    agentError.value = describeError(caught, "无法加载 Agent 详情。");
  }
}

async function openSession(session: ChatSessionSummary): Promise<void> {
  if (agentId.value === session.agent.id && sessionId.value === session.id) {
    return;
  }
  await router.replace(
    `/agents/${encodeURIComponent(session.agent.id)}/chat/${encodeURIComponent(session.id)}`,
  );
}

async function startNewSession(): Promise<void> {
  if (isNewSession.value) {
    void loadSessions();
    return;
  }
  await router.replace(`/agents/${encodeURIComponent(agentId.value)}/chat`);
}

async function retryHistory(): Promise<void> {
  if (sessionId.value === null) return;
  await loadHistory(agentId.value, sessionId.value);
}

function handleLoadEarlier(): void {
  if (sessionId.value === null) return;
  void loadEarlier(agentId.value, sessionId.value);
}

function closeAgentPanel(): void {
  agentPanelOpen.value = false;
}

function handleStop(): void {
  const sid = currentSessionId.value ?? sessionId.value;
  if (sid === null) {
    if (running.value) pendingStop.value = true;
    return;
  }
  void stopTurn(agentId.value, sid);
}

watch([currentSessionId, running], ([sid, isRunning]) => {
  if (!isRunning) {
    pendingStop.value = false;
    return;
  }
  if (pendingStop.value && sid !== null) {
    pendingStop.value = false;
    void stopTurn(agentId.value, sid);
  }
});

function streamSessionHandler(id: string) {
  return (nextSessionId: string): void => {
    pendingStreamSessionId = nextSessionId;
    void router.replace(
      `/agents/${encodeURIComponent(id)}/chat/${encodeURIComponent(nextSessionId)}`,
    );
  };
}

function handleSend(text: string): void {
  const id = agentId.value;
  void sendMessage(id, sessionId.value, text, {
    onSession: streamSessionHandler(id),
  });
}

function handleRetryError(errorId: string): void {
  const id = agentId.value;
  void retryFailedTurn(id, errorId, {
    onSession: streamSessionHandler(id),
  });
}

function onDocumentPointerDown(event: Event): void {
  const target = event.target;
  if (
    agentPanelOpen.value &&
    agentPanelRoot.value !== null &&
    target instanceof Node &&
    !agentPanelRoot.value.contains(target)
  ) {
    closeAgentPanel();
  }
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  closeAgentPanel();
}

watch(
  [agentId, sessionId],
  ([id, sid], previous) => {
    if (id.length === 0) return;
    const agentChanged = previous === undefined || previous[0] !== id;
    if (agentChanged) {
      pendingStreamSessionId = null;
      void loadAgent(id);
    }
    closeAgentPanel();
    void loadSessions();
    if (sid === null) {
      clearHistory();
    } else if (pendingStreamSessionId === sid) {
      pendingStreamSessionId = null;
    } else {
      pendingStreamSessionId = null;
      void loadHistory(id, sid);
    }
  },
  { immediate: true },
);

onMounted(() => {
  document.addEventListener("pointerdown", onDocumentPointerDown);
  window.addEventListener("keydown", onWindowKeydown);
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", onDocumentPointerDown);
  window.removeEventListener("keydown", onWindowKeydown);
  agentSeq += 1;
  dispose();
});
</script>

<template>
  <div
    class="chat-page chat-session-page"
    :data-chat-running="running ? 'true' : 'false'"
    :data-direct-model="isDirectModel ? 'true' : 'false'"
  >
    <div class="chat-body">
      <aside class="chat-sidebar" data-chat-sidebar aria-label="会话列表">
        <ChatSessionSidebar
          :current-agent-id="agentId"
          :current-session-id="sessionId"
          :sessions="sessions"
          :status="sessionsStatus"
          :error="sessionsError"
          :hide-files="isDirectModel"
          :rename-session="renameSession"
          @new-session="startNewSession"
          @select="openSession"
          @retry="loadSessions()"
        />
      </aside>

      <section class="chat-main">
        <MobileBackLink to="/" label="返回会话列表" />
        <div v-if="agentStatus === 'error'" class="chat-agent-error">
          <NoticeWarn :message="agentError?.message ?? '无法加载 Agent 详情。'" />
          <p v-if="agentError?.hint" class="page-hint">{{ agentError.hint }}</p>
          <div class="detail-actions">
            <button
              class="btn"
              type="button"
              data-retry-agent
              @click="loadAgent(agentId)"
            >
              重试
            </button>
            <RouterLink class="btn btn-ghost" to="/">返回列表</RouterLink>
          </div>
        </div>

        <template v-else>
          <div class="chat-message-region">
            <ChatMessageList
              :items="visibleHistoryItems"
              :status="historyStatus"
              :error="historyError"
              :has-session="sessionId !== null"
              :has-earlier="nextCursor !== null"
              :loading-earlier="earlierStatus === 'loading'"
              :earlier-error="earlierError"
              :retryable-error-ids="retryableErrorIds"
              :retry-disabled="sending || running"
              @retry="retryHistory"
              @load-earlier="handleLoadEarlier"
              @retry-error="handleRetryError"
            />
            <div
              v-if="agent && !isDirectModel"
              ref="agentPanelRoot"
              class="chat-agent-panel-anchor"
            >
              <button
                class="chat-agent-panel-toggle"
                type="button"
                aria-label="当前 Agent 面板"
                aria-haspopup="dialog"
                :aria-expanded="agentPanelOpen"
                data-agent-panel-toggle
                @click="agentPanelOpen = !agentPanelOpen"
              >
                ...
              </button>
              <div
                v-if="agentPanelOpen"
                class="chat-agent-panel"
                role="dialog"
                aria-label="当前 Agent 面板"
                data-agent-panel
              >
                <div class="chat-agent-panel-head">
                  <AgentAvatar
                    :id="agent.id"
                    :icon="agent.icon"
                    :size="36"
                    data-agent-panel-avatar
                  />
                  <div class="chat-agent-panel-meta">
                    <div class="chat-agent-panel-name" data-agent-panel-name>
                      {{ agent.name }}
                    </div>
                    <div
                      class="chat-agent-panel-model mono"
                      data-agent-panel-model
                    >
                      {{ agent.model }}
                    </div>
                  </div>
                </div>
                <div class="chat-agent-panel-actions">
                  <RouterLink
                    class="chat-agent-panel-link"
                    :to="`/agents/${encodeURIComponent(agent.id)}`"
                    data-agent-panel-detail
                    @click="closeAgentPanel"
                  >
                    Agent 详情
                  </RouterLink>
                  <a
                    class="chat-agent-panel-link"
                    :href="agentFilesPath(agent.id)"
                    target="_blank"
                    rel="noopener"
                    data-agent-panel-files
                  >
                    文件
                  </a>
                </div>
              </div>
            </div>
          </div>

          <div
            v-if="running && !sending"
            class="chat-running-notice"
            data-running-notice
            role="status"
          >
            <span class="chat-running-dot" aria-hidden="true"></span>
            <span>回合运行中，刷新或断开页面不会中断任务。</span>
          </div>

          <ChatComposer
            :disabled="sending || running"
            :running="running"
            :stopping="stopping || pendingStop"
            @send="handleSend"
            @stop="handleStop"
          />
        </template>
      </section>
    </div>
  </div>
</template>
