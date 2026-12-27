<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  AgentConfig,
  AgentDetailResponse,
  AgentSummary,
} from "../api/types.js";
import type {
  ChatLoadStatus,
  ChatSessionSummary,
  ChatTreeNode,
  DirectModelDefaultsResponse,
  DirectModelUpdateResponse,
  ForkChatSessionResponse,
} from "../api/chat-types.js";
import { agentFilesPath, isDirectModelAgentId } from "../lib/agent-paths.js";
import AgentAvatar from "../components/AgentAvatar.vue";
import ChatBranchConfirmDialog from "../components/ChatBranchConfirmDialog.vue";
import ChatBranchTree from "../components/ChatBranchTree.vue";
import ChatComposer from "../components/ChatComposer.vue";
import ChatMessageList from "../components/ChatMessageList.vue";
import ChatSessionSidebar from "../components/ChatSessionSidebar.vue";
import DirectModelPicker from "../components/DirectModelPicker.vue";
import MobileBackLink from "../components/MobileBackLink.vue";
import NewSessionAgentPicker from "../components/NewSessionAgentPicker.vue";
import NoticeWarn from "../components/NoticeWarn.vue";
import { useAgentPicker } from "../composables/useAgentPicker.js";
import {
  useChat,
  type SendMessageOptions,
} from "../composables/useChat.js";

const route = useRoute();
const router = useRouter();

const agent = ref<AgentConfig | null>(null);
const agentStatus = ref<"loading" | "ready" | "error">("loading");
const agentError = ref<ErrorDescription | null>(null);
const agentPanelOpen = ref(false);
const agentPanelRoot = ref<HTMLElement | null>(null);
let agentSeq = 0;
const {
  pickerOpen,
  agents,
  agentsStatus,
  agentsError,
  loadAgents,
  closePicker: closeAgentPicker,
  togglePicker,
} = useAgentPicker();
// 新会话发送后路由替换到服务端分配的会话，跳过一次历史重载以免打断当前流。
let pendingStreamSessionId: string | null = null;
// 新会话在 turn_start 返回会话 id 前点击停止时，拿到 id 后立即执行取消。
const pendingStop = ref(false);
const pendingFork = ref<{
  sourceSessionId: string;
  sessionName: string;
} | null>(null);

const branchTreeOpen = ref(false);
const branchTreeShowProcess = ref(false);
const branchTreeRoots = ref<ChatTreeNode[]>([]);
const branchTreeStatus = ref<ChatLoadStatus>("idle");
const branchTreeError = ref<ErrorDescription | null>(null);
const branchBusy = ref(false);
let branchTreeSeq = 0;
let branchActionSeq = 0;

type BranchAction =
  | { kind: "navigate"; entryId: string; isUserMessage: boolean }
  | { kind: "fork"; entryId: string }
  | { kind: "clone" };
const branchDialog = ref<BranchAction | null>(null);
const branchDialogError = ref<ErrorDescription | null>(null);

const composerPrefillText = ref("");
const composerPrefillToken = ref(0);

const newSessionModel = ref<string | null>(null);
const newSessionModelManual = ref(false);
const defaultsStatus = ref<"idle" | "loading" | "ready" | "error">("idle");
const defaultsError = ref<ErrorDescription | null>(null);
const modelActionError = ref<ErrorDescription | null>(null);
const modelSaving = ref(false);
let defaultsSeq = 0;
let modelUpdateSeq = 0;

const {
  sessions,
  sessionsStatus,
  sessionsError,
  historyItems,
  historyStatus,
  historyError,
  nextCursor,
  earlierStatus,
  earlierError,
  running,
  sending,
  stopping,
  currentSessionId,
  sessionModel,
  sessionModelAvailable,
  setSessionModelState,
  retryableErrorIds,
  loadSessions,
  renameSession,
  deleteSession,
  loadHistory,
  fetchChatTree,
  navigateChatTree,
  forkChatSession,
  cloneChatSession,
  loadEarlier,
  clearHistory,
  stopTurn,
  sendMessage,
  retryFailedTurn,
  dispose,
} = useChat();

function routeParam(value: string | string[] | undefined): string {
  return Array.isArray(value) ? (value[0] ?? "") : (value ?? "");
}

const agentId = computed(() => routeParam(route.params.id));
const sessionId = computed(() => {
  const raw = routeParam(route.params.sessionId);
  return raw.length > 0 ? raw : null;
});
const isNewSession = computed(() => sessionId.value === null);
const isDirectModel = computed(() => isDirectModelAgentId(agentId.value));
const currentDirectModel = computed(() =>
  isNewSession.value && isDirectModel.value ? newSessionModel.value : sessionModel.value,
);
const directModelBlocked = computed(() => {
  if (!isDirectModel.value) return false;
  if (modelSaving.value) return true;
  if (isNewSession.value) {
    return newSessionModel.value === null;
  }
  return sessionModel.value === null || sessionModelAvailable.value !== true;
});
const visibleHistoryItems = computed(() =>
  isDirectModel.value
    ? historyItems.value.filter(
        (item) => item.type !== "thinking" && item.type !== "tool_call",
      )
    : historyItems.value,
);


function resetDirectModelState(): void {
  defaultsSeq += 1;
  modelUpdateSeq += 1;
  defaultsStatus.value = "idle";
  defaultsError.value = null;
  newSessionModel.value = null;
  newSessionModelManual.value = false;
  modelActionError.value = null;
  modelSaving.value = false;
}

async function loadDirectDefaults(): Promise<void> {
  const seq = ++defaultsSeq;
  defaultsStatus.value = "loading";
  defaultsError.value = null;
  newSessionModel.value = null;
  try {
    const response = await apiRequest<DirectModelDefaultsResponse>(
      "/api/agents/direct-model/chat/defaults",
    );
    if (seq !== defaultsSeq) return;
    if (!newSessionModelManual.value) {
      newSessionModel.value =
        typeof response.model === "string" && response.model.length > 0
          ? response.model
          : null;
    }
    defaultsStatus.value = "ready";
  } catch (caught) {
    if (seq !== defaultsSeq) return;
    defaultsStatus.value = "error";
    defaultsError.value = describeError(caught, "无法加载默认模型。");
  }
}

async function handleModelSelect(model: string): Promise<void> {
  modelActionError.value = null;
  if (!isDirectModel.value) return;
  if (isNewSession.value) {
    if (sending.value || running.value) return;
    newSessionModel.value = model;
    newSessionModelManual.value = true;
    return;
  }
  const sid = sessionId.value;
  if (sid === null) return;
  const seq = ++modelUpdateSeq;
  modelSaving.value = true;
  try {
    const response = await apiRequest<DirectModelUpdateResponse>(
      `/api/agents/direct-model/chat/sessions/${encodeURIComponent(sid)}/model`,
      {
        method: "PUT",
        body: JSON.stringify({ model }),
      },
    );
    if (seq !== modelUpdateSeq || sessionId.value !== sid) return;
    setSessionModelState(response.model, response.modelAvailable === true);
  } catch (caught) {
    if (seq !== modelUpdateSeq || sessionId.value !== sid) return;
    modelActionError.value = describeError(caught, "更新会话模型失败。");
  } finally {
    if (seq === modelUpdateSeq) {
      modelSaving.value = false;
    }
  }
}

async function loadAgent(id: string): Promise<void> {
  const seq = ++agentSeq;
  agentStatus.value = "loading";
  agentError.value = null;
  agent.value = null;
  if (isDirectModelAgentId(id)) {
    agentStatus.value = "ready";
    return;
  }
  try {
    const response = await apiRequest<AgentDetailResponse>(
      `/api/agents/${encodeURIComponent(id)}`,
    );
    if (seq !== agentSeq) return;
    agent.value = response.agent.config;
    agentStatus.value = "ready";
  } catch (caught) {
    if (seq !== agentSeq) return;
    agent.value = null;
    agentStatus.value = "error";
    agentError.value = describeError(caught, "无法加载 Agent 详情。");
  }
}

async function openSession(session: ChatSessionSummary): Promise<void> {
  if (agentId.value === session.agent.id && sessionId.value === session.id) {
    return;
  }
  await router.replace(
    `/agents/${encodeURIComponent(session.agent.id)}/chat/${encodeURIComponent(session.id)}`,
  );
}

function startNewSession(): void {
  pendingFork.value = null;
  togglePicker();
}

async function handleSessionDeleted(
  session: ChatSessionSummary,
): Promise<void> {
  if (session.agent.id === agentId.value && session.id === sessionId.value) {
    branchTreeOpen.value = false;
    pendingFork.value = null;
    await router.replace(
      `/agents/${encodeURIComponent(session.agent.id)}/chat`,
    );
  }
}

async function pickAgent(agent: AgentSummary): Promise<void> {
  pendingFork.value = null;
  closeAgentPicker();
  await router.replace(`/agents/${encodeURIComponent(agent.id)}/chat`);
}

const branchDialogTitle = computed(() => {
  const action = branchDialog.value;
  if (action === null) return "";
  if (action.kind === "clone") return "复制为新会话";
  if (action.kind === "fork") return "切出新会话";
  return action.isUserMessage ? "编辑此消息并切换分支" : "切换分支";
});

const branchDialogDescription = computed(() => {
  const action = branchDialog.value;
  if (action === null) return "";
  if (action.kind === "clone") {
    return "将当前活动分支完整复制为一个独立新会话，原会话保持不变。";
  }
  if (action.kind === "fork") {
    return "将保留这条用户消息之前的历史并创建独立新会话，消息文本会填入输入框；原会话保持不变。";
  }
  if (action.isUserMessage) {
    return "将切换到这条用户消息之前，并把消息文本填入输入框；发送修改后的消息会创建新分支。";
  }
  return "将切换到该分支节点，并在它之后继续对话。";
});

const branchDialogConfirmLabel = computed(() => {
  switch (branchDialog.value?.kind) {
    case "clone":
      return "复制";
    case "fork":
      return "切出新会话";
    case "navigate":
      return "切换";
    default:
      return "继续";
  }
});

const branchDialogWarning = computed(() =>
  running.value || sending.value
    ? "当前回复正在运行，继续将先停止当前回复。"
    : null,
);

function resetBranchPanel(): void {
  branchTreeSeq += 1;
  branchActionSeq += 1;
  branchTreeOpen.value = false;
  branchTreeRoots.value = [];
  branchTreeStatus.value = "idle";
  branchTreeError.value = null;
  branchDialog.value = null;
  branchDialogError.value = null;
  branchBusy.value = false;
}

function toggleBranchTree(): void {
  if (branchTreeOpen.value) {
    branchTreeOpen.value = false;
    return;
  }
  if (sessionId.value === null || isDirectModel.value) return;
  branchTreeOpen.value = true;
  void loadBranchTree();
}

function closeBranchTree(): void {
  branchTreeOpen.value = false;
}

async function loadBranchTree(): Promise<void> {
  const sid = sessionId.value;
  if (sid === null || isDirectModel.value) return;
  const seq = ++branchTreeSeq;
  branchTreeStatus.value = "loading";
  branchTreeError.value = null;
  try {
    const response = await fetchChatTree(
      agentId.value,
      sid,
      branchTreeShowProcess.value,
    );
    if (seq !== branchTreeSeq) return;
    branchTreeRoots.value = response.roots;
    branchTreeStatus.value = "ready";
  } catch (caught) {
    if (seq !== branchTreeSeq) return;
    branchTreeStatus.value = "error";
    branchTreeError.value = describeError(caught, "无法加载分支树。");
  }
}

function setBranchTreeShowProcess(value: boolean): void {
  branchTreeShowProcess.value = value;
  void loadBranchTree();
}

function prefillComposer(text: string): void {
  composerPrefillText.value = text;
  composerPrefillToken.value += 1;
}

function requestTreeSelect(entryId: string, isUserMessage: boolean): void {
  branchDialogError.value = null;
  branchDialog.value = { kind: "navigate", entryId, isUserMessage };
}

function requestFork(entryId: string): void {
  branchDialogError.value = null;
  if (running.value || sending.value) {
    branchDialog.value = { kind: "fork", entryId };
    return;
  }
  void runBranchAction({ kind: "fork", entryId });
}

function requestClone(): void {
  closeAgentPanel();
  if (sessionId.value === null || isDirectModel.value) return;
  branchDialogError.value = null;
  if (running.value || sending.value) {
    branchDialog.value = { kind: "clone" };
    return;
  }
  void runBranchAction({ kind: "clone" });
}

function closeBranchDialog(): void {
  if (branchBusy.value) return;
  branchDialog.value = null;
  branchDialogError.value = null;
}

async function ensureStoppedIfRunning(): Promise<void> {
  if (!running.value && !sending.value) return;
  const sid = currentSessionId.value ?? sessionId.value;
  if (sid === null) return;
  await stopTurn(agentId.value, sid);
}

async function handleForkResult(
  response: ForkChatSessionResponse,
): Promise<void> {
  const id = agentId.value;
  if (response.session !== undefined) {
    branchTreeOpen.value = false;
    await loadSessions();
    await router.push(
      `/agents/${encodeURIComponent(id)}/chat/${encodeURIComponent(response.session.id)}`,
    );
    if (response.editorText.length > 0) {
      prefillComposer(response.editorText);
    }
    return;
  }
  if (response.draft !== undefined) {
    pendingFork.value = response.draft;
    branchTreeOpen.value = false;
    await router.push(`/agents/${encodeURIComponent(id)}/chat`);
    if (response.editorText.length > 0) {
      prefillComposer(response.editorText);
    }
  }
}

async function runBranchAction(
  action: BranchAction,
  summarize = false,
): Promise<void> {
  if (branchBusy.value) return;
  const sid = sessionId.value;
  if (sid === null || isDirectModel.value) return;
  const actionSeq = ++branchActionSeq;
  branchBusy.value = true;
  branchDialogError.value = null;
  try {
    if (running.value || sending.value) {
      await ensureStoppedIfRunning();
    }
    if (actionSeq !== branchActionSeq) return;
    if (action.kind === "navigate") {
      const result = await navigateChatTree(
        agentId.value,
        sid,
        action.entryId,
        summarize,
      );
      branchTreeOpen.value = false;
      await loadHistory(agentId.value, sid);
      if (result.editorText !== undefined) {
        prefillComposer(result.editorText);
      }
    } else if (action.kind === "fork") {
      const response = await forkChatSession(
        agentId.value,
        sid,
        action.entryId,
      );
      await handleForkResult(response);
    } else {
      const response = await cloneChatSession(agentId.value, sid);
      branchTreeOpen.value = false;
      await loadSessions();
      await router.push(
        `/agents/${encodeURIComponent(agentId.value)}/chat/${encodeURIComponent(response.session.id)}`,
      );
    }
    if (actionSeq === branchActionSeq) {
      branchDialog.value = null;
      branchDialogError.value = null;
    }
  } catch (caught) {
    if (actionSeq !== branchActionSeq) return;
    branchDialogError.value = describeError(
      caught,
      action.kind === "clone"
        ? "复制为新会话失败。"
        : action.kind === "fork"
          ? "切出新会话失败。"
          : "切换分支失败。",
    );
    branchDialog.value = action;
  } finally {
    if (actionSeq === branchActionSeq) {
      branchBusy.value = false;
    }
  }
}

function confirmBranchDialog(summarize: boolean): void {
  const action = branchDialog.value;
  if (action === null) return;
  void runBranchAction(action, summarize);
}

async function retryHistory(): Promise<void> {
  if (sessionId.value === null) return;
  await loadHistory(agentId.value, sessionId.value);
}

function handleLoadEarlier(): void {
  if (sessionId.value === null) return;
  void loadEarlier(agentId.value, sessionId.value);
}

function closeAgentPanel(): void {
  agentPanelOpen.value = false;
}

function handleStop(): void {
  const sid = currentSessionId.value ?? sessionId.value;
  if (sid === null) {
    if (running.value) pendingStop.value = true;
    return;
  }
  void stopTurn(agentId.value, sid);
}

watch([currentSessionId, running], ([sid, isRunning]) => {
  if (!isRunning) {
    pendingStop.value = false;
    return;
  }
  if (pendingStop.value && sid !== null) {
    pendingStop.value = false;
    void stopTurn(agentId.value, sid);
  }
});

function directSendOptions(id: string): SendMessageOptions {
  const isDirect = isDirectModelAgentId(id);
  const fallbackModel = newSessionModel.value;
  const fork = !isDirect && sessionId.value === null ? pendingFork.value : null;
  let eventModel: string | undefined;
  const options: SendMessageOptions = {
    ...(fork === null
      ? {}
      : {
          parentSessionId: fork.sourceSessionId,
          sessionName: fork.sessionName,
        }),
    onSession: (nextSessionId) => {
      if (!isDirect) {
        pendingFork.value = null;
      }
      if (isDirect && eventModel === undefined && fallbackModel !== null) {
        setSessionModelState(fallbackModel, true);
      }
      pendingStreamSessionId = nextSessionId;
      void router.replace(
        `/agents/${encodeURIComponent(id)}/chat/${encodeURIComponent(nextSessionId)}`,
      );
    },
  };
  if (isDirect) {
    options.onModel = (model) => {
      eventModel = model;
      setSessionModelState(model, true);
    };
  }
  if (
    isDirect &&
    sessionId.value === null &&
    newSessionModelManual.value &&
    newSessionModel.value !== null
  ) {
    options.model = newSessionModel.value;
  }
  return options;
}

function handleSend(text: string): void {
  const id = agentId.value;
  void sendMessage(id, sessionId.value, text, directSendOptions(id));
}

function handleRetryError(errorId: string): void {
  const id = agentId.value;
  void retryFailedTurn(id, errorId, directSendOptions(id));
}

function onDocumentPointerDown(event: Event): void {
  const target = event.target;
  if (
    agentPanelOpen.value &&
    agentPanelRoot.value !== null &&
    target instanceof Node &&
    !agentPanelRoot.value.contains(target)
  ) {
    closeAgentPanel();
  }
}

function onWindowKeydown(event: KeyboardEvent): void {
  if (event.key !== "Escape") return;
  closeAgentPanel();
  if (branchTreeOpen.value) {
    closeBranchTree();
  }
  if (branchDialog.value !== null) {
    closeBranchDialog();
  }
}

watch(
  [agentId, sessionId],
  ([id, sid], previous) => {
    if (id.length === 0) return;
    const agentChanged = previous === undefined || previous[0] !== id;
    if (agentChanged) {
      pendingStreamSessionId = null;
      void loadAgent(id);
    }
    if (sid !== null && sid !== previous?.[1]) {
      pendingFork.value = null;
    }
    closeAgentPanel();
    closeAgentPicker();
    resetBranchPanel();
    resetDirectModelState();
    if (isDirectModelAgentId(id) && sid === null) {
      void loadDirectDefaults();
    }
    void loadSessions();
    if (sid === null) {
      clearHistory();
    } else if (pendingStreamSessionId === sid) {
      pendingStreamSessionId = null;
    } else {
      pendingStreamSessionId = null;
      void loadHistory(id, sid);
    }
  },
  { immediate: true },
);

onMounted(() => {
  document.addEventListener("pointerdown", onDocumentPointerDown);
  window.addEventListener("keydown", onWindowKeydown);
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", onDocumentPointerDown);
  window.removeEventListener("keydown", onWindowKeydown);
  agentSeq += 1;
  dispose();
});
</script>

<template>
  <div
    class="chat-page chat-session-page"
    :data-chat-running="running ? 'true' : 'false'"
    :data-direct-model="isDirectModel ? 'true' : 'false'"
  >
    <div class="chat-body">
      <aside class="chat-sidebar" data-chat-sidebar aria-label="会话列表">
        <ChatSessionSidebar
          :current-agent-id="agentId"
          :current-session-id="sessionId"
          :sessions="sessions"
          :status="sessionsStatus"
          :error="sessionsError"
          :hide-files="isDirectModel"
          :picking-agent="pickerOpen"
          :rename-session="renameSession"
          :delete-session="deleteSession"
          @new-session="startNewSession"
          @select="openSession"
          @retry="loadSessions()"
          @clone-current="requestClone"
          @deleted="handleSessionDeleted"
        >
          <template #agent-picker>
            <NewSessionAgentPicker
              :agents="agents"
              :status="agentsStatus"
              :error="agentsError"
              @select="pickAgent"
              @cancel="closeAgentPicker"
              @retry="loadAgents"
            />
          </template>
        </ChatSessionSidebar>
      </aside>

      <section class="chat-main">
        <MobileBackLink to="/" label="返回会话列表" />
        <div v-if="agentStatus === 'error'" class="chat-agent-error">
          <NoticeWarn :message="agentError?.message ?? '无法加载 Agent 详情。'" />
          <p v-if="agentError?.hint" class="page-hint">{{ agentError.hint }}</p>
          <div class="detail-actions">
            <button
              class="btn"
              type="button"
              data-retry-agent
              @click="loadAgent(agentId)"
            >
              重试
            </button>
            <RouterLink class="btn btn-ghost" to="/">返回列表</RouterLink>
          </div>
        </div>

        <template v-else>
          <div
            v-if="isDirectModel"
            class="direct-model-bar"
            data-direct-model-bar
          >
            <DirectModelPicker
              :model="currentDirectModel"
              :busy="modelSaving"
              :disabled="isNewSession && (sending || running)"
              @select="handleModelSelect"
            />
            <div class="direct-model-status">
              <template v-if="isNewSession">
                <span
                  v-if="
                    currentDirectModel === null &&
                    defaultsStatus === 'loading'
                  "
                  class="hint"
                  role="status"
                  data-defaults-loading
                >
                  正在加载默认模型…
                </span>
                <div
                  v-else-if="
                    currentDirectModel === null &&
                    defaultsStatus === 'error'
                  "
                  class="direct-model-error"
                  role="alert"
                  data-defaults-error
                >
                  <span>{{ defaultsError?.message ?? "无法加载默认模型。" }}</span>
                  <button
                    class="btn btn-sm"
                    type="button"
                    data-retry-defaults
                    @click="loadDirectDefaults"
                  >
                    重试
                  </button>
                </div>
                <span
                  v-else-if="currentDirectModel === null"
                  class="hint"
                  role="status"
                  data-model-required
                >
                  请选择模型后再发送。
                </span>
              </template>
              <template v-else>
                <span
                  v-if="
                    sessionModel !== null &&
                    sessionModelAvailable !== true
                  "
                  class="direct-model-warning"
                  role="alert"
                  data-model-unavailable
                >
                  当前模型不可用，请重新选择模型。
                </span>
                <span
                  v-else-if="
                    sessionModel === null &&
                    historyStatus === 'ready'
                  "
                  class="hint"
                  role="status"
                  data-model-required
                >
                  尚未选择模型，请选择模型后再发送。
                </span>
              </template>
            </div>
            <div
              v-if="modelActionError"
              class="direct-model-error"
              role="alert"
              data-model-action-error
            >
              <span>{{ modelActionError.message }}</span>
              <span v-if="modelActionError.hint" class="page-hint">
                {{ modelActionError.hint }}
              </span>
            </div>
          </div>
          <div class="chat-message-region">
            <ChatMessageList
              :items="visibleHistoryItems"
              :status="historyStatus"
              :error="historyError"
              :has-session="sessionId !== null"
              :has-earlier="nextCursor !== null"
              :loading-earlier="earlierStatus === 'loading'"
              :earlier-error="earlierError"
              :running="running"
              :retryable-error-ids="retryableErrorIds"
              :retry-disabled="sending || running"
              :can-branch="!isDirectModel && sessionId !== null"
              @retry="retryHistory"
              @load-earlier="handleLoadEarlier"
              @retry-error="handleRetryError"
              @fork="requestFork"
            />
            <div
              v-if="!isDirectModel && sessionId !== null"
              class="chat-branch-anchor"
            >
              <button
                class="chat-agent-panel-toggle chat-branch-toggle"
                type="button"
                aria-label="分支树"
                aria-haspopup="dialog"
                :aria-expanded="branchTreeOpen"
                data-branch-tree-toggle
                @click="toggleBranchTree"
              >
                <svg
                  width="18"
                  height="18"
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
            <ChatBranchTree
              v-if="branchTreeOpen"
              :roots="branchTreeRoots"
              :status="branchTreeStatus"
              :error="branchTreeError"
              :show-process="branchTreeShowProcess"
              :busy="branchBusy"
              :running="running || sending"
              @close="closeBranchTree"
              @retry="loadBranchTree"
              @toggle-process="setBranchTreeShowProcess"
              @select="requestTreeSelect"
              @fork="requestFork"
            />
            <ChatBranchConfirmDialog
              v-if="branchDialog"
              :title="branchDialogTitle"
              :description="branchDialogDescription"
              :confirm-label="branchDialogConfirmLabel"
              :warning="branchDialogWarning"
              :show-summary-option="branchDialog.kind === 'navigate'"
              :busy="branchBusy"
              :error="branchDialogError"
              @close="closeBranchDialog"
              @confirm="confirmBranchDialog"
            />
            <div
              v-if="agent && !isDirectModel"
              ref="agentPanelRoot"
              class="chat-agent-panel-anchor"
            >
              <button
                class="chat-agent-panel-toggle"
                type="button"
                aria-label="当前 Agent 面板"
                aria-haspopup="dialog"
                :aria-expanded="agentPanelOpen"
                data-agent-panel-toggle
                @click="agentPanelOpen = !agentPanelOpen"
              >
                ...
              </button>
              <div
                v-if="agentPanelOpen"
                class="chat-agent-panel"
                role="dialog"
                aria-label="当前 Agent 面板"
                data-agent-panel
              >
                <div class="chat-agent-panel-head">
                  <AgentAvatar
                    :id="agent.id"
                    :icon="agent.icon"
                    :size="36"
                    data-agent-panel-avatar
                  />
                  <div class="chat-agent-panel-meta">
                    <div class="chat-agent-panel-name" data-agent-panel-name>
                      {{ agent.name }}
                    </div>
                    <div
                      class="chat-agent-panel-model mono"
                      data-agent-panel-model
                    >
                      {{ agent.model }}
                    </div>
                  </div>
                </div>
                <div class="chat-agent-panel-actions">
                  <RouterLink
                    class="chat-agent-panel-link"
                    :to="`/agents/${encodeURIComponent(agent.id)}`"
                    data-agent-panel-detail
                    @click="closeAgentPanel"
                  >
                    Agent 详情
                  </RouterLink>
                  <a
                    class="chat-agent-panel-link"
                    :href="agentFilesPath(agent.id)"
                    target="_blank"
                    rel="noopener"
                    data-agent-panel-files
                  >
                    文件
                  </a>
                </div>
              </div>
            </div>
          </div>

          <div
            v-if="running && !sending"
            class="chat-running-notice"
            data-running-notice
            role="status"
          >
            <span class="chat-running-dot" aria-hidden="true"></span>
            <span>回合运行中，刷新或断开页面不会中断任务。</span>
          </div>

          <ChatComposer
            :disabled="sending || running || directModelBlocked"
            :running="running"
            :stopping="stopping || pendingStop"
            :prefill-text="composerPrefillText"
            :prefill-token="composerPrefillToken"
            @send="handleSend"
            @stop="handleStop"
          />
        </template>
      </section>
    </div>
  </div>
</template>
