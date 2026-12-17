<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";
import type { AgentConfig } from "../api/types.js";
import type { ChatLoadStatus, ChatSessionSummary } from "../api/chat-types.js";
import type { ErrorDescription } from "../api/errors.js";
import AgentAvatar from "./AgentAvatar.vue";
import AppMoreMenu from "./AppMoreMenu.vue";

const props = withDefaults(
  defineProps<{
    agent: AgentConfig | null;
    currentAgentId: string | null;
    currentSessionId: string | null;
    sessions: ChatSessionSummary[];
    status: ChatLoadStatus;
    error: ErrorDescription | null;
    pickingAgent?: boolean;
  }>(),
  {
    pickingAgent: false,
  },
);

defineEmits<{
  "new-session": [];
  select: [session: ChatSessionSummary];
  retry: [];
}>();

const filesHref = computed(() =>
  props.currentAgentId === null || props.currentAgentId.length === 0
    ? null
    : `/agents/${encodeURIComponent(props.currentAgentId)}/files`,
);
</script>

<template>
  <div class="chat-sidebar-inner">
    <div class="sidebar-head chat-sidebar-head">
      <h1 class="sidebar-title">Lime Agent</h1>
    </div>

    <div class="chat-sidebar-actions">
      <button
        class="btn btn-primary chat-new-session"
        type="button"
        data-new-session
        @click="$emit('new-session')"
      >
        新建会话
      </button>
      <a
        v-if="filesHref"
        class="btn chat-sidebar-files"
        :href="filesHref"
        target="_blank"
        rel="noopener"
        aria-label="文件"
        title="文件预览"
        data-files-link
      >
        文件
      </a>
      <button
        v-else
        class="btn chat-sidebar-files"
        type="button"
        disabled
        aria-label="文件"
        data-files-link
      >
        文件
      </button>
      <AppMoreMenu />
    </div>

    <div class="chat-session-list">
      <slot v-if="pickingAgent" name="agent-picker" />
      <template v-else>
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
                  session.agent.id === currentAgentId &&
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
      </template>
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
