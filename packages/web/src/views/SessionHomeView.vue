<script setup lang="ts">
import { onMounted, onUnmounted } from "vue";
import { useRouter } from "vue-router";
import type { ChatSessionSummary } from "../api/chat-types.js";
import ChatSessionSidebar from "../components/ChatSessionSidebar.vue";
import { useChat } from "../composables/useChat.js";

const router = useRouter();
const {
  sessions,
  sessionsStatus,
  sessionsError,
  loadSessions,
  dispose,
} = useChat();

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
          :agent="null"
          :current-agent-id="null"
          :current-session-id="null"
          :sessions="sessions"
          :status="sessionsStatus"
          :error="sessionsError"
          @select="openSession"
          @retry="loadSessions"
        />
      </aside>

      <section class="chat-main">
        <div class="chat-home-empty" data-home-empty>
          <p>从左侧选择会话，或新建会话</p>
        </div>
      </section>
    </div>
  </div>
</template>
