<script setup lang="ts">
import { RouterLink } from "vue-router";
import type { AgentSummary } from "../api/types.js";
import type { ErrorDescription } from "../api/errors.js";
import AgentAvatar from "./AgentAvatar.vue";

defineProps<{
  agents: AgentSummary[];
  status: "loading" | "ready" | "error";
  error: ErrorDescription | null;
}>();

defineEmits<{
  select: [agent: AgentSummary];
  cancel: [];
  retry: [];
}>();
</script>

<template>
  <div class="new-session-picker" data-agent-picker>
    <div class="new-session-picker-head">
      <h2 class="new-session-picker-title">选择 Agent</h2>
      <button
        class="btn new-session-picker-cancel"
        type="button"
        data-cancel-agent-picker
        @click="$emit('cancel')"
      >
        取消
      </button>
    </div>

    <div
      v-if="status === 'loading'"
      class="chat-sidebar-state"
      role="status"
    >
      正在加载 Agent…
    </div>

    <div v-else-if="status === 'error'" class="chat-sidebar-state is-error">
      <p class="chat-sidebar-error">
        {{ error?.message ?? "无法加载 Agent 列表。" }}
      </p>
      <p v-if="error?.hint" class="chat-sidebar-hint">{{ error.hint }}</p>
      <button
        class="btn btn-sm"
        type="button"
        data-retry-agents
        @click="$emit('retry')"
      >
        重试
      </button>
    </div>

    <div
      v-else-if="agents.length === 0"
      class="new-session-picker-empty"
      data-agent-picker-empty
    >
      <p>还没有 Agent</p>
      <RouterLink
        class="btn btn-sm new-session-picker-manage"
        to="/agents"
        data-manage-agents
      >
        前往 Agent 管理
      </RouterLink>
    </div>

    <ul v-else class="new-session-picker-list">
      <li v-for="agent in agents" :key="agent.id">
        <button
          class="new-session-picker-item"
          type="button"
          :data-pick-agent-id="agent.id"
          :data-built-in-agent="agent.builtIn === true ? 'true' : undefined"
          @click="$emit('select', agent)"
        >
          <AgentAvatar :id="agent.id" :icon="agent.icon" :size="30" />
          <span class="new-session-picker-text">
            <span class="new-session-picker-name">{{ agent.name }}</span>
            <span
              v-if="agent.builtIn === true"
              class="new-session-picker-desc"
              data-agent-description
            >
              {{ agent.description }}
            </span>
          </span>
        </button>
      </li>
    </ul>
  </div>
</template>
