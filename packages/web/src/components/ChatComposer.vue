<script setup lang="ts">
import { computed, ref } from "vue";

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
    running?: boolean;
    stopping?: boolean;
  }>(),
  {
    disabled: false,
    running: false,
    stopping: false,
  },
);

const emit = defineEmits<{
  send: [text: string];
  stop: [];
}>();

const text = ref("");
const composing = ref(false);
const textarea = ref<HTMLTextAreaElement | null>(null);

const canSend = computed(
  () => !props.disabled && text.value.trim().length > 0,
);

function submit(): void {
  if (!canSend.value) return;
  const message = text.value;
  text.value = "";
  emit("send", message);
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key !== "Enter" || event.shiftKey) return;
  if (composing.value || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  submit();
}

function requestStop(): void {
  if (props.stopping) return;
  emit("stop");
}

function focus(): void {
  textarea.value?.focus();
}

defineExpose({ focus });
</script>

<template>
  <div class="chat-composer">
    <textarea
      ref="textarea"
      v-model="text"
      class="chat-composer-input"
      rows="2"
      placeholder="输入消息…"
      aria-label="消息输入"
      :disabled="disabled"
      @keydown="onKeydown"
      @compositionstart="composing = true"
      @compositionend="composing = false"
    ></textarea>
    <button
      class="btn btn-primary chat-send-button"
      type="button"
      data-send-message
      :disabled="!canSend"
      @click="submit"
    >
      发送
    </button>
    <button
      v-if="running"
      class="btn chat-stop-button"
      type="button"
      data-stop-turn
      :disabled="stopping"
      @click="requestStop"
    >
      {{ stopping ? "停止中…" : "停止" }}
    </button>
  </div>
</template>
