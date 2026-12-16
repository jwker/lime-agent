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
  hasEarlier: boolean;
  loadingEarlier: boolean;
  earlierError: ErrorDescription | null;
}>();

const emit = defineEmits<{ retry: []; loadEarlier: [] }>();

const scroller = ref<HTMLElement | null>(null);

let lastScrollTop = 0;

watch(
  () => [
    props.items.length,
    props.items[0]?.id,
    props.items[props.items.length - 1],
    props.status,
    props.hasEarlier,
    props.loadingEarlier,
    props.earlierError,
  ] as const,
  async (current, previous) => {
    if (props.status !== "ready") return;
    const element = scroller.value;
    if (element === null) return;
    if (previous === undefined) {
      await nextTick();
      element.scrollTop = element.scrollHeight;
      lastScrollTop = element.scrollTop;
      return;
    }
    const [
      length,
      firstId,
      lastItem,
      status,
      hasEarlier,
      loadingEarlier,
      earlierError,
    ] = current;
    const [
      previousLength,
      previousFirstId,
      previousLastItem,
      previousStatus,
      previousHasEarlier,
      previousLoadingEarlier,
      previousEarlierError,
    ] = previous;
    if (
      length === previousLength &&
      firstId === previousFirstId &&
      lastItem === previousLastItem &&
      status === previousStatus &&
      hasEarlier === previousHasEarlier &&
      loadingEarlier === previousLoadingEarlier &&
      earlierError === previousEarlierError
    ) {
      return;
    }
    const chromeChanged =
      hasEarlier !== previousHasEarlier ||
      loadingEarlier !== previousLoadingEarlier ||
      earlierError !== previousEarlierError;
    const preserved =
      previousStatus === "ready" &&
      previousLength > 0 &&
      (chromeChanged || firstId !== previousFirstId);
    if (preserved) {
      const previousHeight = element.scrollHeight;
      const previousTop = element.scrollTop;
      await nextTick();
      element.scrollTop =
        previousTop + (element.scrollHeight - previousHeight);
      lastScrollTop = element.scrollTop;
      return;
    }
    if (
      previousStatus !== "ready" ||
      previousLength === 0 ||
      length !== previousLength ||
      lastItem !== previousLastItem
    ) {
      await nextTick();
      element.scrollTop = element.scrollHeight;
      lastScrollTop = element.scrollTop;
    }
  },
  { immediate: true },
);

function handleScroll(): void {
  const element = scroller.value;
  if (element === null) return;
  const position = element.scrollTop;
  if (position >= lastScrollTop) {
    lastScrollTop = position;
    return;
  }
  lastScrollTop = position;
  if (!props.hasEarlier || props.loadingEarlier || props.earlierError !== null) {
    return;
  }
  if (position <= 64) {
    emit("loadEarlier");
  }
}
</script>

<template>
  <div class="chat-messages" ref="scroller" @scroll="handleScroll">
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
      <div
        v-if="loadingEarlier"
        class="chat-earlier-state"
        data-earlier-loading
        role="status"
      >
        正在加载更早历史…
      </div>
      <div
        v-else-if="earlierError"
        class="chat-earlier-state is-error"
        data-earlier-error
      >
        <span class="chat-earlier-message">{{ earlierError.message }}</span>
        <span v-if="earlierError.hint" class="chat-earlier-hint">
          {{ earlierError.hint }}
        </span>
        <button
          class="btn btn-sm"
          type="button"
          data-retry-earlier
          @click="$emit('loadEarlier')"
        >
          重试
        </button>
      </div>
      <button
        v-else-if="hasEarlier"
        class="chat-load-earlier"
        type="button"
        data-load-earlier
        @click="$emit('loadEarlier')"
      >
        加载更早
      </button>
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
