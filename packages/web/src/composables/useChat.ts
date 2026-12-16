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
  DisplayItem,
} from "../api/chat-types.js";

export interface SendMessageOptions {
  onSession?: (sessionId: string) => void;
}

export function useChat() {
  const sessions = ref<ChatSessionSummary[]>([]);
  const sessionsStatus = ref<ChatLoadStatus>("idle");
  const sessionsError = ref<ErrorDescription | null>(null);
  const historyItems = ref<DisplayItem[]>([]);
  const historyStatus = ref<ChatLoadStatus>("idle");
  const historyError = ref<ErrorDescription | null>(null);
  const running = ref(false);
  const sending = ref(false);
  const currentSessionId = ref<string | null>(null);

  let sessionsSeq = 0;
  let historySeq = 0;
  let localErrorSeq = 0;
  let viewSeq = 0;

  async function loadSessions(agentId: string): Promise<void> {
    const seq = ++sessionsSeq;
    sessionsStatus.value = "loading";
    sessionsError.value = null;
    try {
      const response = await apiRequest<ChatSessionsResponse>(
        `/api/agents/${encodeURIComponent(agentId)}/chat/sessions`,
      );
      if (seq !== sessionsSeq) return;
      sessions.value = response.sessions;
      sessionsStatus.value = "ready";
    } catch (caught) {
      if (seq !== sessionsSeq) return;
      sessions.value = [];
      sessionsStatus.value = "error";
      sessionsError.value = describeError(caught, "无法加载会话列表。");
    }
  }

  async function loadHistory(
    agentId: string,
    sessionId: string,
  ): Promise<void> {
    viewSeq += 1;
    const seq = ++historySeq;
    currentSessionId.value = sessionId;
    historyStatus.value = "loading";
    historyError.value = null;
    historyItems.value = [];
    running.value = false;
    try {
      const response = await apiRequest<ChatHistoryResponse>(
        `/api/agents/${encodeURIComponent(agentId)}/chat/sessions/${encodeURIComponent(sessionId)}/messages`,
      );
      if (seq !== historySeq) return;
      historyItems.value = response.items;
      running.value = response.running;
      historyStatus.value = "ready";
    } catch (caught) {
      if (seq !== historySeq) return;
      historyStatus.value = "error";
      historyError.value = describeError(caught, "无法加载会话历史。");
    }
  }

  function clearHistory(): void {
    viewSeq += 1;
    historySeq += 1;
    currentSessionId.value = null;
    historyItems.value = [];
    historyStatus.value = "idle";
    historyError.value = null;
    running.value = false;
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

  function appendLocalError(message: string, code?: string): void {
    const id = `local-error:${localErrorSeq++}`;
    if (historyItems.value.some((item) => item.id === id)) return;
    historyItems.value = [
      ...historyItems.value,
      {
        type: "error",
        id,
        message,
        ...(code === undefined ? {} : { code }),
      },
    ];
  }

  function applyEvent(
    event: ChatEvent,
    context: {
      agentId: string;
      requestedSessionId: string | null;
      options: SendMessageOptions;
    },
  ): void {
    switch (event.type) {
      case "turn_start": {
        currentSessionId.value = event.sessionId;
        historyStatus.value = "ready";
        historyError.value = null;
        upsertItem(event.userItem);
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
        break;
      case "turn_end": {
        running.value = false;
        sending.value = false;
        if (context.requestedSessionId === null) {
          void loadSessions(context.agentId);
        }
        break;
      }
    }
  }

  async function sendMessage(
    agentId: string,
    sessionId: string | null,
    message: string,
    options: SendMessageOptions = {},
  ): Promise<void> {
    if (sending.value || running.value) return;
    if (message.trim().length === 0) return;

    const requestedSessionId = sessionId;
    const streamView = viewSeq;
    historySeq += 1;
    historyStatus.value = "ready";
    historyError.value = null;
    sending.value = true;
    running.value = true;

    try {
      const { sawTurnEnd } = await streamChatMessage({
        agentId,
        ...(sessionId === null ? {} : { sessionId }),
        message,
        onEvent: (event) => {
          if (viewSeq !== streamView) {
            if (event.type === "turn_end") {
              sending.value = false;
            }
            return;
          }
          applyEvent(event, { agentId, requestedSessionId, options });
        },
      });
      if (!sawTurnEnd && viewSeq === streamView) {
        appendLocalError("事件流意外结束。", "INVALID_RESPONSE");
      }
    } catch (caught) {
      if (
        viewSeq === streamView &&
        !(caught instanceof ApiError && caught.status === 401)
      ) {
        const description = describeError(caught, "发送消息失败。");
        appendLocalError(
          description.message,
          caught instanceof ApiError ? caught.code : "SEND_CHAT_MESSAGE_FAILED",
        );
      }
    } finally {
      if (viewSeq === streamView) {
        running.value = false;
      }
      sending.value = false;
    }
  }

  return {
    sessions,
    sessionsStatus,
    sessionsError,
    historyItems,
    historyStatus,
    historyError,
    running,
    sending,
    currentSessionId,
    loadSessions,
    loadHistory,
    clearHistory,
    sendMessage,
  };
}
