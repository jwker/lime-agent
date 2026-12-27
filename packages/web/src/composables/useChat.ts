import { ref } from "vue";
import {
  ApiError,
  apiRequest,
  streamChatMessage,
} from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  ChatEvent,
  ChatHistoryResponse,
  ChatLoadStatus,
  ChatSessionSummary,
  ChatSessionsResponse,
  ChatTreeResponse,
  CloneChatSessionResponse,
  DisplayItem,
  ForkChatSessionResponse,
  NavigateChatTreeResponse,
  RenameChatSessionResponse,
  SessionNameSource,
} from "../api/chat-types.js";

export const RUNNING_POLL_INTERVAL_MS = 1000;

export interface SendMessageOptions {
  onSession?: (sessionId: string) => void;
  onModel?: (model: string) => void;
  model?: string;
  parentSessionId?: string;
  sessionName?: string;
}

function chatHistoryPath(agentId: string, sessionId: string): string {
  return `/api/agents/${encodeURIComponent(agentId)}/chat/sessions/${encodeURIComponent(sessionId)}/messages`;
}

function normalizeNameSource(value: unknown): SessionNameSource {
  return value === "custom" ? "custom" : "default";
}

function normalizeSessions(
  sessions: ChatSessionSummary[],
): ChatSessionSummary[] {
  return sessions.map((session) => ({
    ...session,
    nameSource: normalizeNameSource(session.nameSource),
  }));
}

function sessionIdentity(agentId: string, sessionId: string): string {
  return `${agentId}:${sessionId}`;
}

function isStreamInterruption(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    error.code === "NETWORK_ERROR" &&
    error.status === 0 &&
    error.phase === "stream"
  );
}

function isTerminalRequestError(error: unknown): boolean {
  return (
    error instanceof ApiError &&
    (error.status === 400 ||
      error.status === 401 ||
      error.status === 403 ||
      error.status === 404)
  );
}

export function useChat() {
  const sessions = ref<ChatSessionSummary[]>([]);
  const sessionsStatus = ref<ChatLoadStatus>("idle");
  const sessionsError = ref<ErrorDescription | null>(null);
  const historyItems = ref<DisplayItem[]>([]);
  const historyStatus = ref<ChatLoadStatus>("idle");
  const historyError = ref<ErrorDescription | null>(null);
  const nextCursor = ref<string | null>(null);
  const earlierStatus = ref<ChatLoadStatus>("idle");
  const earlierError = ref<ErrorDescription | null>(null);
  const running = ref(false);
  const sending = ref(false);
  const stopping = ref(false);
  const currentSessionId = ref<string | null>(null);
  const sessionModel = ref<string | null>(null);
  const sessionModelAvailable = ref<boolean | null>(null);
  const retryableErrorIds = ref<string[]>([]);

  let sessionsSeq = 0;
  let historySeq = 0;
  let earlierSeq = 0;
  let localErrorSeq = 0;
  let viewSeq = 0;
  let pollGeneration = 0;
  let pollTimer: ReturnType<typeof setTimeout> | null = null;
  let activeStreamView: number | null = null;
  let activeStreamController: AbortController | null = null;
  let streamToken = 0;
  let modelRevision = 0;
  let renameRevision = 0;
  const retryTextById = new Map<string, string>();
  const sessionNameOverrides = new Map<
    string,
    { name: string; nameSource: SessionNameSource; revision: number }
  >();

  function clearRetryableErrors(): void {
    retryTextById.clear();
    retryableErrorIds.value = [];
  }

  function registerRetryText(errorId: string, message: string): void {
    if (retryTextById.has(errorId)) return;
    retryTextById.set(errorId, message);
    retryableErrorIds.value = [...retryableErrorIds.value, errorId];
  }

  function updateSessionRunning(
    agentId: string,
    sessionId: string,
    isRunning: boolean,
  ): void {
    const index = sessions.value.findIndex(
      (session) => session.agent.id === agentId && session.id === sessionId,
    );
    if (index === -1) return;
    const current = sessions.value[index];
    if (current === undefined || current.running === isRunning) return;
    const next = [...sessions.value];
    next[index] = { ...current, running: isRunning };
    sessions.value = next;
  }

  function abortActiveStream(): void {
    streamToken += 1;
    activeStreamView = null;
    const controller = activeStreamController;
    activeStreamController = null;
    controller?.abort();
  }

  function stopRunningPoll(): void {
    pollGeneration += 1;
    if (pollTimer !== null) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function applyHistoryModel(response: ChatHistoryResponse): void {
    const model =
      typeof response.model === "string" && response.model.length > 0
        ? response.model
        : null;
    sessionModel.value = model;
    sessionModelAvailable.value =
      model === null ? null : response.modelAvailable === true;
  }

  function setSessionModelState(
    model: string | null,
    available: boolean | null,
  ): void {
    modelRevision += 1;
    sessionModel.value = model;
    sessionModelAvailable.value = model === null ? null : available;
  }

  function applyHistoryReady(
    agentId: string,
    sessionId: string,
    response: ChatHistoryResponse,
    expectedModelRevision: number,
  ): void {
    clearRetryableErrors();
    historyItems.value = response.items;
    nextCursor.value = response.nextCursor ?? null;
    running.value = response.running;
    if (modelRevision === expectedModelRevision) {
      applyHistoryModel(response);
    }
    historyStatus.value = "ready";
    updateSessionRunning(agentId, sessionId, response.running);
  }

  function applyFinishedHistory(
    agentId: string,
    sessionId: string,
    response: ChatHistoryResponse,
    expectedModelRevision: number,
  ): void {
    stopRunningPoll();
    clearRetryableErrors();
    viewSeq += 1;
    historySeq += 1;
    earlierSeq += 1;
    currentSessionId.value = sessionId;
    historyError.value = null;
    earlierStatus.value = "idle";
    earlierError.value = null;
    running.value = false;
    stopping.value = false;
    historyItems.value = response.items;
    nextCursor.value = response.nextCursor ?? null;
    if (modelRevision === expectedModelRevision) {
      applyHistoryModel(response);
    }
    historyStatus.value = "ready";
    updateSessionRunning(agentId, sessionId, false);
  }

  function startRunningPoll(agentId: string, sessionId: string): void {
    stopRunningPoll();
    const generation = pollGeneration;
    const view = viewSeq;
    const isCurrent = (): boolean =>
      generation === pollGeneration && view === viewSeq;

    const schedule = (): void => {
      if (!isCurrent()) return;
      pollTimer = setTimeout(() => {
        pollTimer = null;
        void tick();
      }, RUNNING_POLL_INTERVAL_MS);
    };

    const tick = async (): Promise<void> => {
      if (!isCurrent()) return;
      const modelRevisionAtStart = modelRevision;
      try {
        const response = await apiRequest<ChatHistoryResponse>(
          chatHistoryPath(agentId, sessionId),
        );
        if (!isCurrent()) return;
        if (response.running) {
          updateSessionRunning(agentId, sessionId, true);
          schedule();
          return;
        }
        applyFinishedHistory(
          agentId,
          sessionId,
          response,
          modelRevisionAtStart,
        );
      } catch (caught) {
        if (!isCurrent()) return;
        if (isTerminalRequestError(caught)) {
          stopRunningPoll();
          running.value = false;
          stopping.value = false;
          updateSessionRunning(agentId, sessionId, false);
          appendRequestError(
            caught,
            "无法更新会话运行状态。",
            "READ_CHAT_HISTORY_FAILED",
          );
          return;
        }
        schedule();
      }
    };

    schedule();
  }

  async function loadSessions(): Promise<void> {
    const seq = ++sessionsSeq;
    const requestRevision = renameRevision;
    sessionsStatus.value = "loading";
    sessionsError.value = null;
    try {
      const response = await apiRequest<ChatSessionsResponse>(
        "/api/chat/sessions",
      );
      if (seq !== sessionsSeq) return;
      sessions.value = normalizeSessions(response.sessions).map((session) => {
        const key = sessionIdentity(session.agent.id, session.id);
        const override = sessionNameOverrides.get(key);
        if (override === undefined) return session;
        if (override.revision > requestRevision) {
          return {
            ...session,
            name: override.name,
            nameSource: override.nameSource,
          };
        }
        sessionNameOverrides.delete(key);
        return session;
      });
      sessionsStatus.value = "ready";
    } catch (caught) {
      if (seq !== sessionsSeq) return;
      sessions.value = [];
      sessionsStatus.value = "error";
      sessionsError.value = describeError(caught, "无法加载会话列表。");
    }
  }

  async function renameSession(
    session: ChatSessionSummary,
    name: string | null,
  ): Promise<ChatSessionSummary> {
    const response = await apiRequest<RenameChatSessionResponse>(
      `/api/agents/${encodeURIComponent(session.agent.id)}/chat/sessions/${encodeURIComponent(session.id)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ name }),
      },
    );
    const updated = response.session;
    const nameSource = normalizeNameSource(updated.nameSource);
    renameRevision += 1;
    sessionNameOverrides.set(
      sessionIdentity(session.agent.id, session.id),
      { name: updated.name, nameSource, revision: renameRevision },
    );
    const index = sessions.value.findIndex(
      (entry) =>
        entry.agent.id === session.agent.id && entry.id === session.id,
    );
    if (index !== -1) {
      const current = sessions.value[index]!;
      const next = [...sessions.value];
      next[index] = {
        ...current,
        name: updated.name,
        nameSource,
      };
      sessions.value = next;
    }
    return {
      ...session,
      name: updated.name,
      nameSource,
      ...(updated.createdAt === undefined ? {} : { createdAt: updated.createdAt }),
      ...(updated.running === undefined ? {} : { running: updated.running }),
    };
  }

  async function deleteSession(session: ChatSessionSummary): Promise<void> {
    await apiRequest(
      `/api/agents/${encodeURIComponent(session.agent.id)}/chat/sessions/${encodeURIComponent(session.id)}`,
      { method: "DELETE" },
    );
    sessionNameOverrides.delete(sessionIdentity(session.agent.id, session.id));
    renameRevision += 1;
    sessions.value = sessions.value.filter(
      (entry) =>
        !(entry.agent.id === session.agent.id && entry.id === session.id),
    );
  }

  async function fetchChatTree(
    agentId: string,
    sessionId: string,
    showProcess: boolean,
  ): Promise<ChatTreeResponse> {
    const query = showProcess ? "?process=1" : "";
    return apiRequest<ChatTreeResponse>(
      `/api/agents/${encodeURIComponent(agentId)}/chat/sessions/${encodeURIComponent(sessionId)}/tree${query}`,
    );
  }

  async function navigateChatTree(
    agentId: string,
    sessionId: string,
    entryId: string,
    summarize: boolean,
  ): Promise<NavigateChatTreeResponse> {
    return apiRequest<NavigateChatTreeResponse>(
      `/api/agents/${encodeURIComponent(agentId)}/chat/sessions/${encodeURIComponent(sessionId)}/tree/navigate`,
      {
        method: "POST",
        body: JSON.stringify({ entryId, summarize }),
      },
    );
  }

  async function forkChatSession(
    agentId: string,
    sessionId: string,
    entryId: string,
  ): Promise<ForkChatSessionResponse> {
    return apiRequest<ForkChatSessionResponse>(
      `/api/agents/${encodeURIComponent(agentId)}/chat/sessions/${encodeURIComponent(sessionId)}/fork`,
      {
        method: "POST",
        body: JSON.stringify({ entryId }),
      },
    );
  }

  async function cloneChatSession(
    agentId: string,
    sessionId: string,
  ): Promise<CloneChatSessionResponse> {
    return apiRequest<CloneChatSessionResponse>(
      `/api/agents/${encodeURIComponent(agentId)}/chat/sessions/${encodeURIComponent(sessionId)}/clone`,
      {
        method: "POST",
      },
    );
  }

  async function loadHistory(
    agentId: string,
    sessionId: string,
  ): Promise<void> {
    stopRunningPoll();
    abortActiveStream();
    viewSeq += 1;
    const seq = ++historySeq;
    earlierSeq += 1;
    currentSessionId.value = sessionId;
    historyStatus.value = "loading";
    historyError.value = null;
    historyItems.value = [];
    nextCursor.value = null;
    earlierStatus.value = "idle";
    earlierError.value = null;
    running.value = false;
    sending.value = false;
    stopping.value = false;
    sessionModel.value = null;
    sessionModelAvailable.value = null;
    const modelRevisionAtStart = modelRevision;
    clearRetryableErrors();
    try {
      const response = await apiRequest<ChatHistoryResponse>(
        chatHistoryPath(agentId, sessionId),
      );
      if (seq !== historySeq) return;
      applyHistoryReady(agentId, sessionId, response, modelRevisionAtStart);
      if (response.running && activeStreamView !== viewSeq) {
        startRunningPoll(agentId, sessionId);
      }
    } catch (caught) {
      if (seq !== historySeq) return;
      historyStatus.value = "error";
      historyError.value = describeError(caught, "无法加载会话历史。");
    }
  }

  async function loadEarlier(
    agentId: string,
    sessionId: string,
  ): Promise<void> {
    if (earlierStatus.value === "loading") return;
    const cursor = nextCursor.value;
    if (cursor === null) return;
    const view = viewSeq;
    const seq = ++earlierSeq;
    earlierStatus.value = "loading";
    earlierError.value = null;
    try {
      const query = new URLSearchParams({ before: cursor });
      const response = await apiRequest<ChatHistoryResponse>(
        `${chatHistoryPath(agentId, sessionId)}?${query.toString()}`,
      );
      if (view !== viewSeq || seq !== earlierSeq) return;
      const seen = new Set(historyItems.value.map((item) => item.id));
      const earlier: DisplayItem[] = [];
      for (const item of response.items) {
        if (seen.has(item.id)) continue;
        seen.add(item.id);
        earlier.push(item);
      }
      historyItems.value = [...earlier, ...historyItems.value];
      nextCursor.value = response.nextCursor ?? null;
      earlierStatus.value = "idle";
      if (response.running && activeStreamView !== view) {
        running.value = true;
        updateSessionRunning(agentId, sessionId, true);
        startRunningPoll(agentId, sessionId);
      }
    } catch (caught) {
      if (view !== viewSeq || seq !== earlierSeq) return;
      earlierStatus.value = "error";
      earlierError.value = describeError(caught, "无法加载更早历史。");
    }
  }

  function clearHistory(): void {
    stopRunningPoll();
    abortActiveStream();
    clearRetryableErrors();
    viewSeq += 1;
    historySeq += 1;
    earlierSeq += 1;
    currentSessionId.value = null;
    historyItems.value = [];
    nextCursor.value = null;
    earlierStatus.value = "idle";
    earlierError.value = null;
    historyStatus.value = "idle";
    historyError.value = null;
    running.value = false;
    sending.value = false;
    stopping.value = false;
    sessionModel.value = null;
    sessionModelAvailable.value = null;
  }

  function upsertItem(item: DisplayItem): void {
    const index = historyItems.value.findIndex((entry) => entry.id === item.id);
    if (index === -1) {
      historyItems.value = [...historyItems.value, item];
      return;
    }
    const next = [...historyItems.value];
    next[index] = item;
    historyItems.value = next;
  }

  function appendDelta(itemId: string, delta: string): void {
    const index = historyItems.value.findIndex((entry) => entry.id === itemId);
    if (index === -1) return;
    const item = historyItems.value[index];
    if (item === undefined) return;
    if (item.type !== "assistant_message" && item.type !== "thinking") return;
    const next = [...historyItems.value];
    next[index] = { ...item, text: item.text + delta };
    historyItems.value = next;
  }

  function appendRequestError(
    caught: unknown,
    fallbackMessage: string,
    fallbackCode: string,
    retryText?: string,
  ): void {
    if (caught instanceof ApiError && caught.status === 401) return;
    const description = describeError(caught, fallbackMessage);
    appendLocalError(
      description.message,
      caught instanceof ApiError ? caught.code : fallbackCode,
      retryText,
    );
  }

  function appendLocalError(
    message: string,
    code?: string,
    retryText?: string,
  ): string {
    const id = `local-error:${localErrorSeq++}`;
    if (historyItems.value.some((item) => item.id === id)) return id;
    historyItems.value = [
      ...historyItems.value,
      {
        type: "error",
        id,
        message,
        ...(code === undefined ? {} : { code }),
      },
    ];
    if (retryText !== undefined) {
      registerRetryText(id, retryText);
    }
    return id;
  }

  function applyEvent(
    event: ChatEvent,
    context: {
      agentId: string;
      requestedSessionId: string | null;
      options: SendMessageOptions;
      retryMessage?: string;
    },
  ): void {
    switch (event.type) {
      case "turn_start": {
        currentSessionId.value = event.sessionId;
        historyStatus.value = "ready";
        historyError.value = null;
        upsertItem(event.userItem);
        updateSessionRunning(context.agentId, event.sessionId, true);
        if (event.model !== undefined) {
          context.options.onModel?.(event.model);
        }
        if (
          context.requestedSessionId === null ||
          context.requestedSessionId !== event.sessionId
        ) {
          context.options.onSession?.(event.sessionId);
        }
        break;
      }
      case "item_start":
      case "item_end":
        upsertItem(event.item);
        break;
      case "item_delta":
        appendDelta(event.itemId, event.delta);
        break;
      case "error":
        upsertItem(event.item);
        if (
          context.retryMessage !== undefined &&
          event.item.code !== "CHAT_TURN_CANCELLED"
        ) {
          registerRetryText(event.item.id, context.retryMessage);
        }
        break;
      case "turn_end": {
        const endedSessionId = currentSessionId.value;
        running.value = false;
        sending.value = false;
        stopping.value = false;
        if (endedSessionId !== null) {
          updateSessionRunning(context.agentId, endedSessionId, false);
        }
        if (context.requestedSessionId === null) {
          void loadSessions();
        }
        break;
      }
    }
  }

  async function stopTurn(
    agentId: string,
    sessionId: string,
  ): Promise<void> {
    if (stopping.value) return;
    const view = viewSeq;
    const hasLocalStream = activeStreamView === view;
    stopping.value = true;
    try {
      const response = await apiRequest<{ cancelled: boolean }>(
        `/api/agents/${encodeURIComponent(agentId)}/chat/sessions/${encodeURIComponent(sessionId)}/cancel`,
        { method: "POST" },
      );
      if (view !== viewSeq) return;
      if (!hasLocalStream) {
        await loadHistory(agentId, sessionId);
        return;
      }
      if (!response.cancelled) {
        stopping.value = false;
      }
    } catch (caught) {
      if (view !== viewSeq) return;
      stopping.value = false;
      appendRequestError(caught, "停止回合失败。", "CANCEL_CHAT_TURN_FAILED");
    }
  }

  async function recoverInterruptedStream(
    agentId: string,
    sessionId: string,
    streamView: number,
  ): Promise<void> {
    const modelRevisionAtStart = modelRevision;
    let response: ChatHistoryResponse;
    try {
      response = await apiRequest<ChatHistoryResponse>(
        chatHistoryPath(agentId, sessionId),
      );
    } catch (caught) {
      if (viewSeq !== streamView) return;
      if (isTerminalRequestError(caught)) {
        running.value = false;
        updateSessionRunning(agentId, sessionId, false);
        appendRequestError(
          caught,
          "无法获取会话运行状态。",
          "READ_CHAT_HISTORY_FAILED",
        );
        return;
      }
      running.value = true;
      startRunningPoll(agentId, sessionId);
      return;
    }
    if (viewSeq !== streamView) return;
    if (response.running) {
      running.value = true;
      updateSessionRunning(agentId, sessionId, true);
      startRunningPoll(agentId, sessionId);
      return;
    }
    applyFinishedHistory(agentId, sessionId, response, modelRevisionAtStart);
  }

  async function sendMessage(
    agentId: string,
    sessionId: string | null,
    message: string,
    options: SendMessageOptions = {},
  ): Promise<void> {
    if (sending.value || running.value) return;
    if (message.trim().length === 0) return;

    stopRunningPoll();
    abortActiveStream();
    const requestedSessionId = sessionId;
    const streamView = viewSeq;
    const token = streamToken;
    const controller = new AbortController();
    activeStreamView = streamView;
    activeStreamController = controller;
    historySeq += 1;
    historyStatus.value = "ready";
    historyError.value = null;
    sending.value = true;
    running.value = true;
    if (sessionId !== null) {
      updateSessionRunning(agentId, sessionId, true);
    }

    let streamSessionId: string | null = sessionId;
    let receivedTurnStart = false;
    let interrupted = false;
    let interruptionError: unknown;
    let hasInterruptionError = false;
    let failed = false;
    let failure: unknown;
    try {
      try {
        const { sawTurnEnd } = await streamChatMessage({
          agentId,
          ...(sessionId === null ? {} : { sessionId }),
          ...(options.model === undefined ? {} : { model: options.model }),
          ...(sessionId === null && options.parentSessionId !== undefined
            ? { parentSessionId: options.parentSessionId }
            : {}),
          ...(sessionId === null && options.sessionName !== undefined
            ? { sessionName: options.sessionName }
            : {}),
          message,
          signal: controller.signal,
          onEvent: (event) => {
            if (event.type === "turn_start") {
              receivedTurnStart = true;
              streamSessionId = event.sessionId;
            }
            if (viewSeq !== streamView) {
              if (event.type === "turn_end") {
                const endedSessionId = streamSessionId ?? requestedSessionId;
                if (endedSessionId !== null) {
                  updateSessionRunning(agentId, endedSessionId, false);
                }
                if (requestedSessionId === null) {
                  void loadSessions();
                }
                if (token === streamToken) {
                  sending.value = false;
                }
              }
              return;
            }
            applyEvent(event, {
              agentId,
              requestedSessionId,
              options,
              retryMessage: message,
            });
          },
        });
        if (!sawTurnEnd) interrupted = true;
      } catch (caught) {
        if (
          isStreamInterruption(caught) ||
          (receivedTurnStart && streamSessionId !== null)
        ) {
          interrupted = true;
          interruptionError = caught;
          hasInterruptionError = true;
        } else {
          failed = true;
          failure = caught;
        }
      }

      if (failed) {
        if (viewSeq === streamView) {
          appendRequestError(
            failure,
            "发送消息失败。",
            "SEND_CHAT_MESSAGE_FAILED",
            message,
          );
          running.value = false;
          if (sessionId !== null) {
            updateSessionRunning(agentId, sessionId, false);
          }
        }
      } else if (interrupted && viewSeq === streamView) {
        if (streamSessionId === null) {
          running.value = false;
          if (hasInterruptionError) {
            appendRequestError(
              interruptionError,
              "发送消息失败。",
              "SEND_CHAT_MESSAGE_FAILED",
              message,
            );
          } else {
            appendLocalError("事件流意外结束。", "INVALID_RESPONSE", message);
          }
        } else {
          if (activeStreamView === streamView) {
            activeStreamView = null;
          }
          if (activeStreamController === controller) {
            activeStreamController = null;
          }
          sending.value = false;
          await recoverInterruptedStream(
            agentId,
            streamSessionId,
            streamView,
          );
        }
      }
    } finally {
      if (token === streamToken) {
        if (activeStreamView === streamView) {
          activeStreamView = null;
        }
        if (activeStreamController === controller) {
          activeStreamController = null;
        }
        sending.value = false;
      }
    }
  }

  async function retryFailedTurn(
    agentId: string,
    errorId: string,
    options: SendMessageOptions = {},
  ): Promise<void> {
    if (sending.value || running.value) return;
    const message = retryTextById.get(errorId);
    if (message === undefined) return;
    await sendMessage(agentId, currentSessionId.value, message, options);
  }

  function dispose(): void {
    stopRunningPoll();
    abortActiveStream();
    viewSeq += 1;
    historySeq += 1;
    earlierSeq += 1;
    sending.value = false;
    stopping.value = false;
  }

  return {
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
  };
}
