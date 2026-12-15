<script setup lang="ts">
import { ref, watch } from "vue";
import type { AgentTarget, CopyAgentInput } from "../api/types.js";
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
  submit: [payload: CopyAgentInput];
  close: [];
}>();

const targetId = ref("");
const copyName = ref("");
const fieldError = ref("");

watch(
  () => props.agent?.id,
  () => {
    targetId.value = "";
    copyName.value = "";
    fieldError.value = "";
  },
);

function close(): void {
  if (props.submitting) return;
  emit("close");
}

function submit(): void {
  if (props.submitting) return;
  const trimmedTarget = targetId.value.trim();
  if (trimmedTarget.length === 0) {
    fieldError.value = "请输入目标 id。";
    return;
  }
  const trimmedName = copyName.value.trim();
  emit(
    "submit",
    trimmedName.length === 0
      ? { targetId: trimmedTarget }
      : { targetId: trimmedTarget, name: trimmedName },
  );
}
</script>

<template>
  <template v-if="agent">
    <div class="overlay is-open" @click.self="close"></div>
    <div
      class="dialog is-open"
      role="dialog"
      aria-modal="true"
      aria-labelledby="copy-dialog-title"
    >
      <div class="dialog-head">
        <h2 id="copy-dialog-title">复制 Agent</h2>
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
      <p>
        把 {{ agent.name }}（{{ agent.id }}）的配置和扩展、技能资源复制为新的
        Agent，不复制会话、日志和运行产物。
      </p>
      <form @submit.prevent="submit">
        <div class="dialog-body">
          <div class="field">
            <label for="copy-target-id">目标 id</label>
            <div>
              <input
                id="copy-target-id"
                v-model="targetId"
                class="input mono"
                name="targetId"
                type="text"
                autocomplete="off"
                placeholder="例如 writer-copy"
                :disabled="submitting"
                :aria-invalid="fieldError ? 'true' : undefined"
                @input="fieldError = ''"
              />
              <div v-if="fieldError" class="hint is-error" role="alert">
                {{ fieldError }}
              </div>
              <div v-else class="hint">
                小写字母、数字和连字符，不能与现有 Agent 重复。
              </div>
            </div>
          </div>
          <div class="field">
            <label for="copy-name">副本名称</label>
            <div>
              <input
                id="copy-name"
                v-model="copyName"
                class="input"
                name="name"
                type="text"
                autocomplete="off"
                :placeholder="`${agent.name} 副本`"
                :disabled="submitting"
              />
              <div class="hint">
                可选，留空使用“{{ agent.name }} 副本”。
              </div>
            </div>
          </div>
          <div v-if="serverError" class="create-error dialog-error" role="alert">
            <NoticeWarn :message="serverError.message" />
            <div v-if="serverError.hint" class="page-hint">
              {{ serverError.hint }}
            </div>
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
            class="btn btn-primary"
            type="submit"
            data-submit-copy
            :disabled="submitting"
          >
            {{ submitting ? "正在复制…" : "复制" }}
          </button>
        </div>
      </form>
    </div>
  </template>
</template>
