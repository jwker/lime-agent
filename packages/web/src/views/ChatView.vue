<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type { AgentConfig, AgentDetailResponse } from "../api/types.js";
import ChatComposer from "../components/ChatComposer.vue";
import ChatMessageList from "../components/ChatMessageList.vue";
import ChatSessionSidebar from "../components/ChatSessionSidebar.vue";
import NoticeWarn from "../components/NoticeWarn.vue";
import { useChat } from "../composables/useChat.js";
import { formatChatTime } from "../lib/time.js";

const route = useRoute();
const router = useRouter();

const agent = ref<AgentConfig | null>(null);
const agentStatus = ref<"loading" | "ready" | "error">("loading");
const agentError = ref<ErrorDescription | null>(null);
const sidebarOpen = ref(false);
const composerRef = ref<InstanceType<typeof ChatComposer> | null>(null);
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

const currentSession = computed(
  () => sessions.value.find((session) => session.id === sessionId.value) ?? null,
);

const titleText = computed(() => {
  if (sessionId.value === null) return "新会话";
  return currentSession.value?.name ?? sessionId.value;
});

async function loadAgent(id: string): Promise<void> {
  const seq = ++agentSeq;
  agentStatus.value = "loading";
  agentError.value = null;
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

function focusComposer(): void {
  void nextTick(() => composerRef.value?.focus());
}

async function openSession(id: string): Promise<void> {
  sidebarOpen.value = false;
  if (sessionId.value === id) return;
  await router.push(
    `/agents/${encodeURIComponent(agentId.value)}/chat/${encodeURIComponent(id)}`,
  );
}

async function startNewSession(): Promise<void> {
  sidebarOpen.value = false;
  if (sessionId.value === null) {
    void loadSessions(agentId.value);
    focusComposer();
    return;
  }
  await router.push(`/agents/${encodeURIComponent(agentId.value)}/chat`);
}

async function retryHistory(): Promise<void> {
  if (sessionId.value === null) return;
  await loadHistory(agentId.value, sessionId.value);
}

function handleLoadEarlier(): void {
  if (sessionId.value === null) return;
  void loadEarlier(agentId.value, sessionId.value);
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

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && sidebarOpen.value) {
    sidebarOpen.value = false;
  }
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
    sidebarOpen.value = false;
    void loadSessions(id);
    if (sid === null) {
      clearHistory();
      focusComposer();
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
  window.addEventListener("keydown", onWindowKeydown);
});

onUnmounted(() => {
  window.removeEventListener("keydown", onWindowKeydown);
  agentSeq += 1;
  dispose();
});
</script>

<template>
  <div class="chat-page">
    <div class="chat-body">
      <div
        v-if="sidebarOpen"
        class="chat-sidebar-backdrop"
        data-sidebar-backdrop
        @click="sidebarOpen = false"
      ></div>

      <aside
        class="chat-sidebar"
        :class="{ 'is-open': sidebarOpen }"
        aria-label="会话列表"
      >
        <ChatSessionSidebar
          :agent="agent"
          :sessions="sessions"
          :status="sessionsStatus"
          :error="sessionsError"
          :current-session-id="sessionId"
          @new-session="startNewSession"
          @select="openSession"
          @retry="loadSessions(agentId)"
          @close="sidebarOpen = false"
        />
      </aside>

      <section class="chat-main">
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
          <header class="chat-titlebar">
            <div class="chat-title">
              <h1 class="serif">{{ titleText }}</h1>
              <span
                v-if="currentSession"
                class="chat-title-time mono"
              >
                {{ formatChatTime(currentSession.createdAt) }}
              </span>
            </div>
          </header>

          <div class="chat-message-region">
            <button
              class="chat-sidebar-toggle"
              type="button"
              aria-label="打开会话列表"
              data-open-sidebar
              @click="sidebarOpen = true"
            >
              <svg
                width="18"
                height="18"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <path d="M4 7h16M4 12h16M4 17h16" />
              </svg>
            </button>
            <ChatMessageList
              :items="historyItems"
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
            ref="composerRef"
            :disabled="sending || running"
            :running="running"
            :stopping="stopping || pendingStop"
            @send="handleSend"
            @stop="handleStop"
          />
        </template>
      </section>
    </div>

    <footer v-if="agentStatus !== 'error'" class="chat-statusbar">
      <span class="chat-status-left">
        <span
          class="chat-status-dot"
          :class="{ 'is-running': running }"
          aria-hidden="true"
        ></span>
        <span>{{ running ? "运行中" : "空闲" }}</span>
      </span>
      <span class="chat-status-hint">
        {{ running ? "当前回合运行中" : "Enter 发送 · Shift + Enter 换行" }}
      </span>
    </footer>
  </div>
</template>
