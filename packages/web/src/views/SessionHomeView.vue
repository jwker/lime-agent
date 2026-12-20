<script setup lang="ts">
import { onMounted, onUnmounted, ref } from "vue";
import { useRouter } from "vue-router";
import { apiRequest } from "../api/client.js";
import type { ChatSessionSummary } from "../api/chat-types.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type { AgentListResponse, AgentSummary } from "../api/types.js";
import ChatSessionSidebar from "../components/ChatSessionSidebar.vue";
import NewSessionAgentPicker from "../components/NewSessionAgentPicker.vue";
import { useChat } from "../composables/useChat.js";

const router = useRouter();
const {
  sessions,
  sessionsStatus,
  sessionsError,
  loadSessions,
  renameSession,
  dispose,
} = useChat();

const pickerOpen = ref(false);
const agents = ref<AgentSummary[]>([]);
const agentsStatus = ref<"loading" | "ready" | "error">("loading");
const agentsError = ref<ErrorDescription | null>(null);
let agentsSeq = 0;

async function loadAgents(): Promise<void> {
  const seq = ++agentsSeq;
  agentsStatus.value = "loading";
  agentsError.value = null;
  try {
    const response = await apiRequest<AgentListResponse>("/api/agents");
    if (seq !== agentsSeq) return;
    agents.value = response.agents;
    agentsStatus.value = "ready";
  } catch (caught) {
    if (seq !== agentsSeq) return;
    agents.value = [];
    agentsStatus.value = "error";
    agentsError.value = describeError(caught, "无法加载 Agent 列表。");
  }
}

function closeAgentPicker(): void {
  pickerOpen.value = false;
  agentsSeq += 1;
}

function toggleAgentPicker(): void {
  if (pickerOpen.value) {
    closeAgentPicker();
    return;
  }
  pickerOpen.value = true;
  void loadAgents();
}

async function pickAgent(agent: AgentSummary): Promise<void> {
  closeAgentPicker();
  await router.push(`/agents/${encodeURIComponent(agent.id)}/chat`);
}

async function openSession(session: ChatSessionSummary): Promise<void> {
  await router.push(
    `/agents/${encodeURIComponent(session.agent.id)}/chat/${encodeURIComponent(session.id)}`,
  );
}

onMounted(() => {
  void loadSessions();
});

onUnmounted(() => {
  agentsSeq += 1;
  dispose();
});
</script>

<template>
  <div class="chat-page session-home" data-session-home>
    <div class="chat-body">
      <aside
        class="chat-sidebar"
        data-chat-sidebar
        aria-label="会话列表"
      >
        <ChatSessionSidebar
          :current-agent-id="null"
          :current-session-id="null"
          :sessions="sessions"
          :status="sessionsStatus"
          :error="sessionsError"
          :picking-agent="pickerOpen"
          :rename-session="renameSession"
          @new-session="toggleAgentPicker"
          @select="openSession"
          @retry="loadSessions"
        >
          <template #agent-picker>
            <NewSessionAgentPicker
              :agents="agents"
              :status="agentsStatus"
              :error="agentsError"
              @select="pickAgent"
              @cancel="closeAgentPicker"
              @retry="loadAgents"
            />
          </template>
        </ChatSessionSidebar>
      </aside>

      <section class="chat-main">
        <div class="chat-home-empty" data-home-empty>
          <p>从左侧选择会话，或新建会话</p>
        </div>
      </section>
    </div>
  </div>
</template>
