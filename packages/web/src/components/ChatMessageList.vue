<script setup lang="ts">
import { nextTick, ref, watch } from "vue";
import type { ChatLoadStatus, DisplayItem } from "../api/chat-types.js";
import type { ErrorDescription } from "../api/errors.js";
import ChatMarkdown from "./ChatMarkdown.vue";
import ChatProcessItem from "./ChatProcessItem.vue";

const props = defineProps<{
  items: DisplayItem[];
  status: ChatLoadStatus;
  error: ErrorDescription | null;
  hasSession: boolean;
}>();

defineEmits<{ retry: [] }>();

const scroller = ref<HTMLElement | null>(null);

watch(
  () => [
    props.items.length,
    props.items[props.items.length - 1],
    props.status,
  ],
  async () => {
    if (props.status !== "ready") return;
    await nextTick();
    const element = scroller.value;
    if (element !== null) {
      element.scrollTop = element.scrollHeight;
    }
  },
  { immediate: true },
);
</script>

<template>
  <div class="chat-messages" ref="scroller">
    <div v-if="status === 'loading'" class="chat-state" role="status">
      正在加载历史…
    </div>

    <div v-else-if="status === 'error'" class="chat-state is-error">
      <p class="chat-state-error">{{ error?.message ?? "无法加载会话历史。" }}</p>
      <p v-if="error?.hint" class="chat-state-hint">{{ error.hint }}</p>
      <button class="btn btn-sm" type="button" data-retry-history @click="$emit('retry')">
        重试
      </button>
    </div>

    <div v-else-if="items.length === 0" class="chat-empty" data-empty-chat>
      <div class="chat-empty-mark" aria-hidden="true">···</div>
      <p v-if="hasSession">这个会话还没有消息。</p>
      <p v-else>还没有消息，输入第一条消息开始对话。</p>
    </div>

    <div v-else class="chat-message-stack">
      <template v-for="item in items" :key="item.id">
        <div
          v-if="item.type === 'user_message'"
          class="chat-row chat-row-user"
          data-item-type="user_message"
        >
          <div class="chat-bubble chat-bubble-user">
            <ChatMarkdown :text="item.text" />
          </div>
        </div>
        <div
          v-else-if="item.type === 'assistant_message'"
          class="chat-row chat-row-assistant"
          data-item-type="assistant_message"
        >
          <div class="chat-bubble chat-bubble-assistant">
            <ChatMarkdown :text="item.text" />
          </div>
        </div>
        <div
          v-else-if="item.type === 'thinking' || item.type === 'tool_call'"
          class="chat-row chat-row-process"
          :data-item-type="item.type"
        >
          <ChatProcessItem :item="item" />
        </div>
        <div
          v-else-if="item.type === 'error'"
          class="chat-row chat-row-error"
          data-item-type="error"
        >
          <div class="chat-bubble chat-bubble-error" role="alert">
            {{ item.message }}
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
