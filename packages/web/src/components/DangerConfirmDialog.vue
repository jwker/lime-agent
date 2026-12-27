<script setup lang="ts">
import type { ErrorDescription } from "../api/errors.js";
import NoticeWarn from "./NoticeWarn.vue";

const props = withDefaults(
  defineProps<{
    title: string;
    message: string;
    warning: string;
    confirmLabel: string;
    busyLabel: string;
    busy?: boolean;
    error?: ErrorDescription | null;
    confirmData?: string;
  }>(),
  {
    busy: false,
    error: null,
    confirmData: "confirm-danger",
  },
);

const emit = defineEmits<{
  confirm: [];
  close: [];
}>();

function close(): void {
  if (props.busy) return;
  emit("close");
}

function confirm(): void {
  if (props.busy) return;
  emit("confirm");
}
</script>

<template>
  <div class="overlay is-open" @click.self="close"></div>
  <div
    class="dialog is-open"
    role="alertdialog"
    aria-modal="true"
    aria-labelledby="danger-dialog-title"
  >
    <div class="dialog-head">
      <h2 id="danger-dialog-title">{{ title }}</h2>
      <button
        class="btn btn-sm btn-ghost dialog-close"
        type="button"
        aria-label="关闭"
        :disabled="busy"
        @click="close"
      >
        ×
      </button>
    </div>
    <p>{{ message }}</p>
    <p class="dialog-warning">{{ warning }}</p>
    <div v-if="error" class="create-error dialog-error" role="alert">
      <NoticeWarn :message="error.message" />
      <div v-if="error.hint" class="page-hint">{{ error.hint }}</div>
    </div>
    <div class="dialog-actions">
      <button class="btn" type="button" :disabled="busy" @click="close">
        取消
      </button>
      <button
        class="btn btn-danger"
        type="button"
        :data-confirm-danger="confirmData"
        :disabled="busy"
        @click="confirm"
      >
        {{ busy ? busyLabel : confirmLabel }}
      </button>
    </div>
  </div>
</template>
