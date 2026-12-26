<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from "vue";
import type { ChatLoadStatus, DisplayItem } from "../api/chat-types.js";
import type { ErrorDescription } from "../api/errors.js";
import {
  deriveChatRows,
  type ProcessGroup,
} from "../lib/process-groups.js";
import ChatMarkdown from "./ChatMarkdown.vue";
import ChatProcessGroup from "./ChatProcessGroup.vue";

const props = withDefaults(
  defineProps<{
    items: DisplayItem[];
    status: ChatLoadStatus;
    error: ErrorDescription | null;
    hasSession: boolean;
    hasEarlier: boolean;
    loadingEarlier: boolean;
    earlierError: ErrorDescription | null;
    running?: boolean;
    retryableErrorIds?: string[];
    retryDisabled?: boolean;
    canBranch?: boolean;
  }>(),
  {
    running: false,
    retryableErrorIds: () => [],
    retryDisabled: false,
    canBranch: false,
  },
);

const rows = computed(() => deriveChatRows(props.items, props.running));

const groupOverrides = reactive<Record<string, boolean>>({});

function isGroupExpanded(group: ProcessGroup): boolean {
  for (const id of group.itemIds) {
    const override = groupOverrides[id];
    if (override !== undefined) return override;
  }
  return group.hasFailure;
}

function toggleGroup(group: ProcessGroup): void {
  const next = !isGroupExpanded(group);
  for (const id of group.itemIds) {
    groupOverrides[id] = next;
  }
}

watch(
  () => props.items,
  (items) => {
    if (items.length === 0) {
      for (const id of Object.keys(groupOverrides)) {
        delete groupOverrides[id];
      }
      return;
    }
    const present = new Set(items.map((item) => item.id));
    for (const id of Object.keys(groupOverrides)) {
      if (!present.has(id)) delete groupOverrides[id];
    }
  },
  { immediate: true },
);

const emit = defineEmits<{
  retry: [];
  loadEarlier: [];
  retryError: [itemId: string];
  fork: [entryId: string];
}>();

function userMessageEntryId(itemId: string): string {
  return itemId.endsWith(":user")
    ? itemId.slice(0, -":user".length)
    : itemId;
}

function isRetryableError(itemId: string): boolean {
  return props.retryableErrorIds.includes(itemId);
}

function errorTitle(item: Extract<DisplayItem, { type: "error" }>): string {
  return item.code === "CHAT_TURN_CANCELLED"
    ? "回合已取消"
    : "本回合运行失败";
}

const scroller = ref<HTMLElement | null>(null);

const FOLLOW_RESUME_THRESHOLD_PX = 32;

let lastScrollTop = 0;
let isFollowingBottom = true;

function distanceToBottom(element: HTMLElement): number {
  return element.scrollHeight - element.scrollTop - element.clientHeight;
}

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
      isFollowingBottom = true;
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
    const addedUserMessage =
      length > previousLength &&
      lastItem?.type === "user_message" &&
      lastItem.id !== previousLastItem?.id;
    if (addedUserMessage) {
      isFollowingBottom = true;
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
    const resetFollowing =
      previousStatus !== "ready" || previousLength === 0;
    if (resetFollowing) {
      isFollowingBottom = true;
    }
    if (!isFollowingBottom) return;
    if (
      resetFollowing ||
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
  const movedUp = position < lastScrollTop;
  const movedDown = position > lastScrollTop;
  lastScrollTop = position;
  if (movedUp) {
    isFollowingBottom = false;
  } else if (
    movedDown &&
    distanceToBottom(element) <= FOLLOW_RESUME_THRESHOLD_PX
  ) {
    isFollowingBottom = true;
  }
  if (!movedUp) return;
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
      <div class="chat-empty-mark" aria-hidden="true"></div>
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
      <template v-for="row in rows" :key="row.key">
        <div
          v-if="row.kind === 'item' && row.item.type === 'user_message'"
          class="chat-row chat-row-user"
          data-item-type="user_message"
        >
          <div class="chat-user-message-wrap">
            <div class="chat-bubble chat-bubble-user">
              <ChatMarkdown :text="row.item.text" />
            </div>
            <button
              v-if="canBranch"
              class="chat-fork-action"
              type="button"
              title="切出新会话"
              aria-label="切出新会话"
              data-fork-message
              :data-fork-entry="userMessageEntryId(row.item.id)"
              @click="$emit('fork', userMessageEntryId(row.item.id))"
            >
              <svg
                width="14"
                height="14"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                stroke-width="2"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
              >
                <circle cx="6" cy="5" r="2" />
                <circle cx="6" cy="19" r="2" />
                <circle cx="18" cy="12" r="2" />
                <path d="M6 7v10M8 7c4 0 4 5 8 5" />
              </svg>
            </button>
          </div>
        </div>
        <div
          v-else-if="row.kind === 'item' && row.item.type === 'assistant_message'"
          class="chat-row chat-row-assistant"
          data-item-type="assistant_message"
        >
          <div class="chat-bubble chat-bubble-assistant">
            <ChatMarkdown :text="row.item.text" />
          </div>
        </div>
        <div
          v-else-if="row.kind === 'process_group'"
          class="chat-row chat-row-process-group"
          data-item-type="process_group"
        >
          <ChatProcessGroup
            :group="row.group"
            :items="row.items"
            :expanded="isGroupExpanded(row.group)"
            @toggle="toggleGroup(row.group)"
          />
        </div>
        <div
          v-else-if="row.kind === 'item' && row.item.type === 'error'"
          class="chat-row chat-row-error"
          data-item-type="error"
        >
          <div class="error-item" role="alert">
            <svg
              class="icon error-icon"
              aria-hidden="true"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
            >
              <path d="M12 9v4" />
              <path d="M12 17h.01" />
              <path
                d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z"
              />
            </svg>
            <div class="error-content">
              <div class="error-title">{{ errorTitle(row.item) }}</div>
              <div class="error-message">{{ row.item.message }}</div>
              <div
                v-if="row.item.code || isRetryableError(row.item.id)"
                class="error-foot"
              >
                <span v-if="row.item.code" class="mono error-code">
                  {{ row.item.code }}
                </span>
                <button
                  v-if="isRetryableError(row.item.id)"
                  type="button"
                  class="btn btn-sm retry-btn"
                  data-retry-error
                  :disabled="retryDisabled"
                  @click="emit('retryError', row.item.id)"
                >
                  <svg
                    class="icon"
                    width="14"
                    height="14"
                    aria-hidden="true"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                  >
                    <path d="M21 12a9 9 0 1 1-2.6-6.4" />
                    <path d="M21 3v6h-6" />
                  </svg>
                  重试
                </button>
              </div>
            </div>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
