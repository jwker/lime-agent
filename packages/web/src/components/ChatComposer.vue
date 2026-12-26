<script setup lang="ts">
import { computed, ref, watch } from "vue";

const props = withDefaults(
  defineProps<{
    disabled?: boolean;
    running?: boolean;
    stopping?: boolean;
    prefillText?: string;
    prefillToken?: number;
  }>(),
  {
    disabled: false,
    running: false,
    stopping: false,
    prefillText: "",
    prefillToken: 0,
  },
);

const emit = defineEmits<{
  send: [text: string];
  stop: [];
}>();

const text = ref("");
const composing = ref(false);
const textarea = ref<HTMLTextAreaElement | null>(null);

watch(
  () => props.prefillToken,
  (token) => {
    if (token > 0) {
      text.value = props.prefillText;
    }
  },
);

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
      class="grad-orb chat-send-button"
      type="button"
      data-send-message
      :disabled="!canSend"
      aria-label="发送"
      @click="submit"
    >
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.1"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M12 19V5M6 11l6-6 6 6" />
      </svg>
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
