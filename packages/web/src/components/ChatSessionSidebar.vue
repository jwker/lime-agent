<script setup lang="ts">
import { computed, nextTick, ref } from "vue";
import { RouterLink } from "vue-router";
import type {
  ChatLoadStatus,
  ChatSessionSummary,
} from "../api/chat-types.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import { agentFilesPath } from "../lib/agent-paths.js";
import AgentAvatar from "./AgentAvatar.vue";
import AppMoreMenu from "./AppMoreMenu.vue";
import DangerConfirmDialog from "./DangerConfirmDialog.vue";

const props = withDefaults(
  defineProps<{
    currentAgentId: string | null;
    currentSessionId: string | null;
    sessions: ChatSessionSummary[];
    status: ChatLoadStatus;
    error: ErrorDescription | null;
    pickingAgent?: boolean;
    hideFiles?: boolean;
    renameSession: (
      session: ChatSessionSummary,
      name: string | null,
    ) => Promise<ChatSessionSummary>;
    deleteSession: (session: ChatSessionSummary) => Promise<void>;
  }>(),
  {
    pickingAgent: false,
    hideFiles: false,
  },
);

const emit = defineEmits<{
  "new-session": [];
  select: [session: ChatSessionSummary];
  retry: [];
  cloneCurrent: [];
  deleted: [session: ChatSessionSummary];
}>();

const SESSION_NAME_MAX_LENGTH = 80;

const filesHref = computed(() =>
  props.hideFiles ||
  props.currentAgentId === null ||
  props.currentAgentId.length === 0
    ? null
    : agentFilesPath(props.currentAgentId),
);

const editingKey = ref<string | null>(null);
const draftName = ref("");
const saveError = ref<string | null>(null);
const saving = ref(false);
const rootRef = ref<HTMLElement | null>(null);

const deleteTarget = ref<ChatSessionSummary | null>(null);
const deleteError = ref<ErrorDescription | null>(null);
const deleting = ref(false);

function requestDelete(session: ChatSessionSummary): void {
  if (session.running || deleting.value || saving.value) return;
  deleteTarget.value = session;
  deleteError.value = null;
}

function closeDeleteDialog(): void {
  if (deleting.value) return;
  deleteTarget.value = null;
  deleteError.value = null;
}

async function confirmDelete(): Promise<void> {
  const session = deleteTarget.value;
  if (session === null || deleting.value) return;
  deleting.value = true;
  deleteError.value = null;
  try {
    await props.deleteSession(session);
    deleteTarget.value = null;
    deleteError.value = null;
    emit("deleted", session);
  } catch (caught) {
    deleteError.value = describeError(caught, "删除会话失败。");
  } finally {
    deleting.value = false;
  }
}

function sessionKey(session: ChatSessionSummary): string {
  return `${session.agent.id}:${session.id}`;
}

const editingSession = computed<ChatSessionSummary | null>(() => {
  if (editingKey.value === null) return null;
  return (
    props.sessions.find((session) => sessionKey(session) === editingKey.value) ??
    null
  );
});

const normalizedDraft = computed(() =>
  draftName.value.replace(/\s+/gu, " ").trim(),
);
const draftLength = computed(() => [...normalizedDraft.value].length);
const validationMessage = computed<string | null>(() => {
  if (draftLength.value === 0) return "会话名称不能为空。";
  if (draftLength.value > SESSION_NAME_MAX_LENGTH) {
    return `会话名称不能超过 ${SESSION_NAME_MAX_LENGTH} 个字符。`;
  }
  return null;
});
const isUnchanged = computed(
  () =>
    editingSession.value !== null &&
    normalizedDraft.value === editingSession.value.name,
);
const canSave = computed(
  () =>
    validationMessage.value === null &&
    !isUnchanged.value &&
    !saving.value,
);

function startEdit(session: ChatSessionSummary): void {
  if (session.id.length === 0 || saving.value) return;
  editingKey.value = sessionKey(session);
  draftName.value = session.name;
  saveError.value = null;
  void nextTick(() => {
    const input = rootRef.value?.querySelector<HTMLInputElement>(
      "[data-session-name-input]",
    );
    input?.focus();
    input?.select();
  });
}

function closeEdit(): void {
  editingKey.value = null;
  draftName.value = "";
  saveError.value = null;
}

function cancelEdit(): void {
  if (saving.value) return;
  closeEdit();
}

function describeRenameError(caught: unknown): string {
  const description = describeError(caught, "保存会话名称失败。");
  return description.hint === undefined
    ? description.message
    : `${description.message} ${description.hint}`;
}

async function saveEdit(): Promise<void> {
  const session = editingSession.value;
  if (session === null || saving.value) return;
  if (validationMessage.value !== null || isUnchanged.value) return;
  saving.value = true;
  saveError.value = null;
  try {
    await props.renameSession(session, normalizedDraft.value);
    closeEdit();
  } catch (caught) {
    saveError.value = describeRenameError(caught);
  } finally {
    saving.value = false;
  }
}

async function restoreDefault(): Promise<void> {
  const session = editingSession.value;
  if (session === null || saving.value) return;
  saving.value = true;
  saveError.value = null;
  try {
    await props.renameSession(session, null);
    closeEdit();
  } catch (caught) {
    saveError.value = describeRenameError(caught);
  } finally {
    saving.value = false;
  }
}

function handleInputBlur(event: FocusEvent): void {
  const related = event.relatedTarget;
  const editRoot =
    event.currentTarget instanceof HTMLElement
      ? event.currentTarget.closest(".chat-session-edit")
      : null;
  if (
    related instanceof Node &&
    editRoot !== null &&
    editRoot.contains(related)
  ) {
    return;
  }
  void saveEdit();
}

function handleInputKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    cancelEdit();
    return;
  }
  if (event.key !== "Enter") return;
  if (event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  void saveEdit();
}
</script>

<template>
  <div ref="rootRef" class="chat-sidebar-inner">
    <div class="sidebar-head chat-sidebar-head">
      <h1 class="sidebar-title">Lime Agent</h1>
    </div>

    <div class="chat-sidebar-actions">
      <button
        class="btn btn-primary chat-new-session"
        type="button"
        data-new-session
        @click="$emit('new-session')"
      >
        新建会话
      </button>
      <template v-if="!hideFiles">
        <a
          v-if="filesHref"
          class="btn chat-sidebar-files"
          :href="filesHref"
          target="_blank"
          rel="noopener"
          aria-label="文件"
          title="文件预览"
          data-files-link
        >
          文件
        </a>
        <button
          v-else
          class="btn chat-sidebar-files"
          type="button"
          disabled
          aria-label="文件"
          data-files-link
        >
          文件
        </button>
      </template>
      <AppMoreMenu />
    </div>

    <div class="chat-session-list">
      <slot v-if="pickingAgent" name="agent-picker" />
      <template v-else>
        <div
          v-if="status === 'loading'"
          class="chat-sidebar-state"
          role="status"
        >
          正在加载会话…
        </div>

        <div v-else-if="status === 'error'" class="chat-sidebar-state is-error">
          <p class="chat-sidebar-error">{{ error?.message ?? "无法加载会话列表。" }}</p>
          <p v-if="error?.hint" class="chat-sidebar-hint">{{ error.hint }}</p>
          <button class="btn btn-sm" type="button" data-retry-sessions @click="$emit('retry')">
            重试
          </button>
        </div>

        <div v-else-if="sessions.length === 0" class="chat-sidebar-state">
          还没有会话
        </div>

        <ul v-else class="chat-session-items">
          <li
            v-for="session in sessions"
            :key="sessionKey(session)"
            class="chat-session-row"
            :class="{
              'is-editing': editingKey === sessionKey(session),
            }"
          >
            <div
              v-if="editingKey === sessionKey(session)"
              class="chat-session-edit"
              data-session-rename-editor
            >
              <input
                v-model="draftName"
                class="chat-session-edit-input"
                type="text"
                aria-label="会话名称"
                :aria-invalid="validationMessage !== null"
                data-session-name-input
                @input="saveError = null"
                @keydown="handleInputKeydown"
                @blur="handleInputBlur"
              />
              <p
                v-if="saveError"
                class="chat-session-edit-error"
                role="alert"
                data-session-name-error
              >
                {{ saveError }}
              </p>
              <p
                v-else-if="validationMessage"
                class="chat-session-edit-error"
                role="alert"
                data-session-name-error
              >
                {{ validationMessage }}
              </p>
              <div class="chat-session-edit-actions">
                <button
                  class="chat-session-edit-btn is-primary"
                  type="button"
                  data-save-session-name
                  :disabled="!canSave"
                  @mousedown.prevent
                  @click="saveEdit"
                >
                  保存
                </button>
                <button
                  class="chat-session-edit-btn"
                  type="button"
                  data-cancel-session-rename
                  :disabled="saving"
                  @mousedown.prevent
                  @click="cancelEdit"
                >
                  取消
                </button>
                <button
                  v-if="session.nameSource === 'custom'"
                  class="chat-session-edit-btn is-secondary"
                  type="button"
                  data-restore-session-name
                  :disabled="saving"
                  @mousedown.prevent
                  @click="restoreDefault"
                >
                  恢复默认名称
                </button>
              </div>
            </div>

            <template v-else>
              <div
                class="chat-session-item"
                :class="{
                  'is-active':
                    session.agent.id === currentAgentId &&
                    session.id === currentSessionId,
                  'has-clone':
                    session.agent.id === currentAgentId &&
                    session.id === currentSessionId &&
                    session.id.length > 0,
                }"
                :data-session-id="session.id"
                :data-session-agent-id="session.agent.id"
                @click="$emit('select', session)"
              >
                <button
                  class="chat-session-select"
                  type="button"
                >
                  <span class="chat-session-name">{{ session.name }}</span>
                  <span class="chat-session-meta">
                    <span class="chat-session-agent-wrap">
                      <AgentAvatar
                        :id="session.agent.id"
                        :icon="session.agent.icon"
                        :size="16"
                      />
                      <span class="chat-session-agent">{{ session.agent.name }}</span>
                    </span>
                    <span
                      v-if="session.running"
                      class="chat-session-running"
                      data-session-running
                    >
                      <span
                        class="chat-session-running-dot"
                        aria-hidden="true"
                      ></span>
                      运行中
                    </span>
                  </span>
                </button>
                <button
                  v-if="
                    session.agent.id === currentAgentId &&
                    session.id === currentSessionId &&
                    session.id.length > 0
                  "
                  class="chat-session-clone"
                  type="button"
                  :aria-label="`复制为新会话：${session.name}`"
                  title="复制为新会话"
                  :disabled="saving"
                  data-clone-session
                  @click.stop="$emit('cloneCurrent')"
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="square"
                    aria-hidden="true"
                  >
                    <rect x="5" y="5" width="8" height="8" />
                    <path d="M3 11V3h8" />
                  </svg>
                </button>
                <button
                  v-if="session.id.length > 0"
                  class="chat-session-rename"
                  type="button"
                  :aria-label="`重命名会话：${session.name}`"
                  title="重命名会话"
                  :disabled="saving"
                  data-rename-session
                  @click.stop="startEdit(session)"
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="square"
                    aria-hidden="true"
                  >
                    <path d="M10.5 2.5l3 3-7.5 7.5H3v-3z" />
                    <path d="M9 4l3 3" />
                  </svg>
                </button>
                <button
                  v-if="session.id.length > 0"
                  class="chat-session-delete"
                  type="button"
                  aria-label="删除会话"
                  :title="session.running ? '运行中不可删除' : '删除会话'"
                  :disabled="session.running || saving || deleting"
                  data-delete-session
                  @click.stop="requestDelete(session)"
                >
                  <svg
                    viewBox="0 0 16 16"
                    width="14"
                    height="14"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="1.5"
                    stroke-linecap="square"
                    aria-hidden="true"
                  >
                    <path d="M3 4.5h10" />
                    <path d="M6 4.5V3h4v1.5" />
                    <path d="M4.5 4.5l.5 8.5h6l.5-8.5" />
                    <path d="M6.5 7v3.5M9.5 7v3.5" />
                  </svg>
                </button>
              </div>
            </template>
          </li>
        </ul>
      </template>
    </div>

    <div class="chat-sidebar-footer">
      <RouterLink class="chat-sidebar-trash-link" to="/trash" data-trash-link>
        回收站
      </RouterLink>
    </div>

    <DangerConfirmDialog
      v-if="deleteTarget"
      title="删除会话？"
      :message="`删除会话「${deleteTarget.name}」？`"
      warning="会话将移到回收站，可在回收站中恢复。"
      confirm-label="删除"
      busy-label="正在删除…"
      :busy="deleting"
      :error="deleteError"
      confirm-data="delete-session"
      @close="closeDeleteDialog"
      @confirm="confirmDelete"
    />
  </div>
</template>
