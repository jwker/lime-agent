<script setup lang="ts">
import { ref } from "vue";
import type { ErrorDescription } from "../api/errors.js";
import NoticeWarn from "./NoticeWarn.vue";

const props = withDefaults(
  defineProps<{
    title: string;
    description: string;
    confirmLabel?: string;
    warning?: string | null;
    showSummaryOption?: boolean;
    busy?: boolean;
    error?: ErrorDescription | null;
  }>(),
  {
    confirmLabel: "继续",
    warning: null,
    showSummaryOption: false,
    busy: false,
    error: null,
  },
);

const emit = defineEmits<{
  close: [];
  confirm: [summarize: boolean];
}>();

const summarize = ref(false);

function close(): void {
  if (props.busy) return;
  emit("close");
}

function confirm(): void {
  if (props.busy) return;
  emit("confirm", props.showSummaryOption ? summarize.value : false);
}
</script>

<template>
  <div class="overlay is-open" @click.self="close"></div>
  <div
    class="dialog is-open branch-confirm-dialog"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="branch-confirm-title"
    data-branch-dialog
  >
    <div class="dialog-head">
      <h2 id="branch-confirm-title">{{ title }}</h2>
      <button
        class="btn btn-sm btn-ghost dialog-close"
        type="button"
        aria-label="关闭"
        :disabled="busy"
        data-branch-cancel
        @click="close"
      >
        ×
      </button>
    </div>
    <p class="branch-confirm-description">{{ description }}</p>
    <p v-if="warning" class="dialog-warning" data-branch-running-warning>
      {{ warning }}
    </p>
    <label
      v-if="showSummaryOption"
      class="branch-confirm-summary"
      data-branch-summary-option
    >
      <input
        v-model="summarize"
        type="checkbox"
        :disabled="busy"
        data-branch-summary-checkbox
      />
      <span>生成原分支摘要（调用当前模型）</span>
    </label>
    <div v-if="error" class="create-error dialog-error" role="alert">
      <NoticeWarn :message="error.message" />
      <div v-if="error.hint" class="page-hint">{{ error.hint }}</div>
    </div>
    <div class="dialog-actions">
      <button
        class="btn"
        type="button"
        :disabled="busy"
        data-branch-dialog-cancel
        @click="close"
      >
        取消
      </button>
      <button
        class="btn btn-primary"
        type="button"
        :disabled="busy"
        data-branch-confirm
        @click="confirm"
      >
        {{ busy ? "处理中…" : confirmLabel }}
      </button>
    </div>
  </div>
</template>
