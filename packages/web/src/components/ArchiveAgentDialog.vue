<script setup lang="ts">
import type { AgentTarget } from "../api/types.js";
import type { ErrorDescription } from "../api/errors.js";
import NoticeWarn from "./NoticeWarn.vue";

const props = withDefaults(
  defineProps<{
    agent: AgentTarget | null;
    submitting?: boolean;
    serverError?: ErrorDescription | null;
  }>(),
  { submitting: false, serverError: null },
);

const emit = defineEmits<{
  confirm: [];
  close: [];
}>();

function close(): void {
  if (props.submitting) return;
  emit("close");
}

function confirm(): void {
  if (props.submitting) return;
  emit("confirm");
}
</script>

<template>
  <template v-if="agent">
    <div class="overlay is-open" @click.self="close"></div>
    <div
      class="dialog is-open"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="archive-dialog-title"
    >
      <div class="dialog-head">
        <h2 id="archive-dialog-title">归档 Agent</h2>
        <button
          class="btn btn-sm btn-ghost dialog-close"
          type="button"
          aria-label="关闭"
          :disabled="submitting"
          @click="close"
        >
          ×
        </button>
      </div>
      <p>确定要归档 {{ agent.name }}（{{ agent.id }}）吗？</p>
      <p class="dialog-warning">
        归档后，Agent 目录会移动到数据根目录的 .trash/ 中，第二期不提供恢复功能。
      </p>
      <div v-if="serverError" class="create-error dialog-error" role="alert">
        <NoticeWarn :message="serverError.message" />
        <div v-if="serverError.hint" class="page-hint">
          {{ serverError.hint }}
        </div>
      </div>
      <div class="dialog-actions">
        <button
          class="btn"
          type="button"
          :disabled="submitting"
          @click="close"
        >
          取消
        </button>
        <button
          class="btn btn-danger"
          type="button"
          data-confirm-archive
          :disabled="submitting"
          @click="confirm"
        >
          {{ submitting ? "正在归档…" : "归档" }}
        </button>
      </div>
    </div>
  </template>
</template>
