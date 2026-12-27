<script setup lang="ts">
import { onMounted, onUnmounted } from "vue";
import { useRouter } from "vue-router";
import type { ChatSessionSummary } from "../api/chat-types.js";
import type { AgentSummary } from "../api/types.js";
import ChatSessionSidebar from "../components/ChatSessionSidebar.vue";
import NewSessionAgentPicker from "../components/NewSessionAgentPicker.vue";
import { useAgentPicker } from "../composables/useAgentPicker.js";
import { useChat } from "../composables/useChat.js";

const router = useRouter();
const {
  sessions,
  sessionsStatus,
  sessionsError,
  loadSessions,
  renameSession,
  deleteSession,
  dispose,
} = useChat();

const {
  pickerOpen,
  agents,
  agentsStatus,
  agentsError,
  loadAgents,
  closePicker: closeAgentPicker,
  togglePicker: toggleAgentPicker,
} = useAgentPicker();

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
          :delete-session="deleteSession"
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
