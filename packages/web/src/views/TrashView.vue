<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import { apiRequest } from "../api/client.js";
import type { ChatLoadStatus, ChatTrashItem, ChatTrashResponse } from "../api/chat-types.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import AgentAvatar from "../components/AgentAvatar.vue";
import DangerConfirmDialog from "../components/DangerConfirmDialog.vue";

type ConfirmAction =
  | { kind: "delete"; item: ChatTrashItem }
  | { kind: "clear" };

const items = ref<ChatTrashItem[]>([]);
const status = ref<ChatLoadStatus>("idle");
const loadError = ref<ErrorDescription | null>(null);
const actionError = ref<ErrorDescription | null>(null);
const busyItemKey = ref<string | null>(null);
const confirmAction = ref<ConfirmAction | null>(null);
const actionBusy = ref(false);

const dateFormatter = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});

const confirmTitle = computed(() =>
  confirmAction.value?.kind === "delete" ? "永久删除会话？" : "清空回收站？",
);
const confirmMessage = computed(() => {
  const action = confirmAction.value;
  if (action === null) return "";
  if (action.kind === "delete") {
    return `永久删除会话「${action.item.name}」？`;
  }
  return "清空回收站中的所有会话？";
});
const confirmLabel = computed(() =>
  confirmAction.value?.kind === "delete" ? "永久删除" : "清空回收站",
);
const confirmBusyLabel = computed(() =>
  confirmAction.value?.kind === "delete" ? "正在删除…" : "正在清空…",
);
const confirmData = computed(() =>
  confirmAction.value?.kind === "delete"
    ? "permanent-delete-session"
    : "clear-trash",
);

function itemKey(item: ChatTrashItem): string {
  return `${item.agent.id}\u0000${item.sessionId}`;
}

function itemPath(item: ChatTrashItem): string {
  return `/api/chat/trash/${encodeURIComponent(item.agent.id)}/${encodeURIComponent(item.sessionId)}`;
}

function formatDeletedAt(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : dateFormatter.format(date);
}

function isItemBusy(item: ChatTrashItem): boolean {
  return actionBusy.value || busyItemKey.value !== null;
}

async function loadTrash(): Promise<void> {
  status.value = "loading";
  loadError.value = null;
  try {
    const response = await apiRequest<ChatTrashResponse>("/api/chat/trash");
    items.value = response.items;
    status.value = "ready";
  } catch (caught) {
    items.value = [];
    status.value = "error";
    loadError.value = describeError(caught, "无法加载回收站。");
  }
}

async function restoreItem(item: ChatTrashItem): Promise<void> {
  if (isItemBusy(item)) return;
  busyItemKey.value = itemKey(item);
  actionError.value = null;
  try {
    await apiRequest(`${itemPath(item)}/restore`, { method: "POST" });
    items.value = items.value.filter(
      (entry) => itemKey(entry) !== itemKey(item),
    );
  } catch (caught) {
    actionError.value = describeError(caught, "恢复会话失败。");
  } finally {
    busyItemKey.value = null;
  }
}

function requestDelete(item: ChatTrashItem): void {
  if (isItemBusy(item)) return;
  actionError.value = null;
  confirmAction.value = { kind: "delete", item };
}

function requestClear(): void {
  if (actionBusy.value || busyItemKey.value !== null || items.value.length === 0) {
    return;
  }
  actionError.value = null;
  confirmAction.value = { kind: "clear" };
}

function closeConfirm(): void {
  if (actionBusy.value) return;
  confirmAction.value = null;
  actionError.value = null;
}

async function confirmActionRun(): Promise<void> {
  const action = confirmAction.value;
  if (action === null || actionBusy.value) return;
  actionBusy.value = true;
  actionError.value = null;
  try {
    if (action.kind === "delete") {
      await apiRequest(itemPath(action.item), { method: "DELETE" });
      items.value = items.value.filter(
        (entry) => itemKey(entry) !== itemKey(action.item),
      );
    } else {
      await apiRequest("/api/chat/trash", { method: "DELETE" });
      items.value = [];
    }
    confirmAction.value = null;
    actionError.value = null;
  } catch (caught) {
    actionError.value = describeError(
      caught,
      action.kind === "delete" ? "永久删除会话失败。" : "清空回收站失败。",
    );
  } finally {
    actionBusy.value = false;
  }
}

onMounted(() => {
  void loadTrash();
});
</script>

<template>
  <div class="detail-page trash-page" data-trash-page>
    <header class="trash-head">
      <RouterLink class="btn btn-ghost" to="/" data-trash-back>
        返回会话列表
      </RouterLink>
      <h1 class="trash-title">回收站</h1>
      <button
        class="btn btn-danger"
        type="button"
        data-clear-trash
        :disabled="items.length === 0 || actionBusy || busyItemKey !== null"
        @click="requestClear"
      >
        清空回收站
      </button>
    </header>

    <div
      v-if="actionError && confirmAction === null"
      class="trash-action-error"
      role="alert"
      data-trash-action-error
    >
      <span>{{ actionError.message }}</span>
      <span v-if="actionError.hint" class="page-hint">{{ actionError.hint }}</span>
    </div>

    <div v-if="status === 'loading'" class="trash-state" role="status">
      正在加载回收站…
    </div>

    <div v-else-if="status === 'error'" class="trash-state is-error">
      <p>{{ loadError?.message ?? "无法加载回收站。" }}</p>
      <p v-if="loadError?.hint" class="page-hint">{{ loadError.hint }}</p>
      <button class="btn btn-sm" type="button" data-retry-trash @click="loadTrash">
        重试
      </button>
    </div>

    <div v-else-if="items.length === 0" class="trash-state" data-trash-empty>
      回收站为空
    </div>

    <ul v-else class="trash-items" data-trash-items>
      <li
        v-for="item in items"
        :key="itemKey(item)"
        class="trash-item"
        :data-trash-session-id="item.sessionId"
        :data-trash-agent-id="item.agent.id"
      >
        <div class="trash-item-main">
          <span class="trash-item-name">{{ item.name }}</span>
          <span class="trash-item-meta">
            <span class="chat-session-agent-wrap">
              <AgentAvatar
                :id="item.agent.id"
                :icon="item.agent.icon"
                :size="16"
              />
              <span class="chat-session-agent">{{ item.agent.name }}</span>
            </span>
            <span class="trash-item-date" data-trash-deleted-at>
              {{ formatDeletedAt(item.deletedAt) }}
            </span>
          </span>
        </div>
        <div class="trash-item-actions">
          <button
            class="btn btn-sm"
            type="button"
            data-restore-trash-item
            :disabled="isItemBusy(item)"
            @click="restoreItem(item)"
          >
            恢复
          </button>
          <button
            class="btn btn-sm btn-danger"
            type="button"
            data-permanent-delete-trash-item
            :disabled="isItemBusy(item)"
            @click="requestDelete(item)"
          >
            永久删除
          </button>
        </div>
      </li>
    </ul>

    <DangerConfirmDialog
      v-if="confirmAction"
      :title="confirmTitle"
      :message="confirmMessage"
      warning="永久删除后无法恢复。"
      :confirm-label="confirmLabel"
      :busy-label="confirmBusyLabel"
      :busy="actionBusy"
      :error="actionError"
      :confirm-data="confirmData"
      @close="closeConfirm"
      @confirm="confirmActionRun"
    />
  </div>
</template>
