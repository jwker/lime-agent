<script setup lang="ts">
import { RouterLink } from "vue-router";
import type { AgentConfig } from "../api/types.js";
import type { ChatLoadStatus, ChatSessionSummary } from "../api/chat-types.js";
import type { ErrorDescription } from "../api/errors.js";
import AgentAvatar from "./AgentAvatar.vue";
import { formatChatTime } from "../lib/time.js";

defineProps<{
  agent: AgentConfig | null;
  sessions: ChatSessionSummary[];
  status: ChatLoadStatus;
  error: ErrorDescription | null;
  currentSessionId: string | null;
}>();

defineEmits<{
  "new-session": [];
  select: [id: string];
  retry: [];
  close: [];
}>();
</script>

<template>
  <div class="chat-sidebar-inner">
    <div class="chat-sidebar-head">
      <div class="chat-sidebar-heading">
        <h2 class="serif">会话</h2>
        <span class="chat-session-count mono">{{ sessions.length }}</span>
      </div>
      <div class="chat-sidebar-head-actions">
        <button
          class="btn btn-primary btn-sm"
          type="button"
          data-new-session
          @click="$emit('new-session')"
        >
          新建会话
        </button>
        <button
          class="btn btn-ghost btn-sm chat-sidebar-close"
          type="button"
          aria-label="关闭会话列表"
          data-close-sidebar
          @click="$emit('close')"
        >
          ×
        </button>
      </div>
    </div>

    <div class="chat-session-list">
      <div
        v-if="status === 'loading'"
        class="chat-sidebar-state"
        role="status"
      >
        正在加载会话…
      </div>

      <div v-else-if="status === 'error'" class="chat-sidebar-state is-error">
        <p class="chat-sidebar-error">{{ error?.message ?? "无法加载会话列表。" }}</p>
        <p v-if="error?.hint" class="chat-sidebar-hint">{{ error.hint }}</p>
        <button class="btn btn-sm" type="button" data-retry-sessions @click="$emit('retry')">
          重试
        </button>
      </div>

      <div v-else-if="sessions.length === 0" class="chat-sidebar-state">
        还没有会话
      </div>

      <ul v-else class="chat-session-items">
        <li v-for="session in sessions" :key="session.id">
          <button
            class="chat-session-item"
            :class="{ 'is-active': session.id === currentSessionId }"
            type="button"
            :data-session-id="session.id"
            @click="$emit('select', session.id)"
          >
            <span class="chat-session-name">{{ session.name }}</span>
            <span class="chat-session-meta">
              <span
                v-if="session.running"
                class="chat-session-running"
                data-session-running
              >
                <span
                  class="chat-session-running-dot"
                  aria-hidden="true"
                ></span>
                运行中
              </span>
              <span class="chat-session-time mono">{{ formatChatTime(session.createdAt) }}</span>
            </span>
          </button>
        </li>
      </ul>
    </div>

    <div v-if="agent" class="chat-sidebar-foot">
      <div class="chat-agent-identity">
        <AgentAvatar :id="agent.id" :size="36" />
        <div class="chat-agent-meta">
          <div class="chat-agent-name">{{ agent.name }}</div>
          <div class="chat-agent-model mono">{{ agent.model }}</div>
        </div>
      </div>
      <RouterLink
        class="btn btn-sm chat-agent-detail-link"
        :to="`/agents/${encodeURIComponent(agent.id)}`"
        data-agent-detail
      >
        Agent 详情
      </RouterLink>
      <p class="chat-scope-hint">仅显示 workspace 目录作用域会话</p>
    </div>
  </div>
</template>
