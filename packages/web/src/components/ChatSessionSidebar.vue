<script setup lang="ts">
import { RouterLink } from "vue-router";
import type { AgentConfig } from "../api/types.js";
import type { ChatLoadStatus, ChatSessionSummary } from "../api/chat-types.js";
import type { ErrorDescription } from "../api/errors.js";
import AgentAvatar from "./AgentAvatar.vue";

defineProps<{
  agent: AgentConfig | null;
  agentId: string;
  sessions: ChatSessionSummary[];
  status: ChatLoadStatus;
  error: ErrorDescription | null;
  currentSessionId: string | null;
}>();

defineEmits<{
  "new-session": [];
  select: [session: ChatSessionSummary];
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
        <RouterLink
          class="btn btn-ghost chat-sidebar-home"
          to="/"
          replace
          aria-label="返回首页"
          title="返回首页"
          data-home-link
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
            <path d="M3 10.5 12 3l9 7.5" />
            <path d="M5 9.5V21h14V9.5" />
            <path d="M9.5 21v-6h5v6" />
          </svg>
        </RouterLink>
        <a
          class="btn btn-ghost chat-sidebar-home chat-sidebar-files"
          :href="`/agents/${encodeURIComponent(agentId)}/files`"
          target="_blank"
          rel="noopener"
          aria-label="文件"
          title="文件预览"
          data-files-link
        >
          文件
        </a>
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
        <li v-for="session in sessions" :key="`${session.agent.id}:${session.id}`">
          <button
            class="chat-session-item"
            :class="{
              'is-active':
                session.agent.id === agentId &&
                session.id === currentSessionId,
            }"
            type="button"
            :data-session-id="session.id"
            :data-session-agent-id="session.agent.id"
            @click="$emit('select', session)"
          >
            <span class="chat-session-name">{{ session.name }}</span>
            <span class="chat-session-meta">
              <span class="chat-session-agent">{{ session.agent.name }}</span>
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
            </span>
          </button>
        </li>
      </ul>
    </div>

    <div v-if="agent" class="chat-sidebar-foot">
      <RouterLink
        class="chat-agent-identity"
        :to="`/agents/${encodeURIComponent(agent.id)}`"
        title="查看 Agent 详情"
        data-agent-detail
      >
        <AgentAvatar :id="agent.id" :size="36" />
        <div class="chat-agent-meta">
          <div class="chat-agent-name">{{ agent.name }}</div>
          <div class="chat-agent-model mono">{{ agent.model }}</div>
        </div>
        <svg
          class="chat-agent-chevron"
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
          <path d="m9 6 6 6-6 6" />
        </svg>
      </RouterLink>
    </div>
  </div>
</template>
