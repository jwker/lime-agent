import { ref } from "vue";
import { apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import type {
  ChatHistoryResponse,
  ChatLoadStatus,
  ChatSessionSummary,
  ChatSessionsResponse,
  DisplayItem,
} from "../api/chat-types.js";

export function useChat() {
  const sessions = ref<ChatSessionSummary[]>([]);
  const sessionsStatus = ref<ChatLoadStatus>("idle");
  const sessionsError = ref<ErrorDescription | null>(null);
  const historyItems = ref<DisplayItem[]>([]);
  const historyStatus = ref<ChatLoadStatus>("idle");
  const historyError = ref<ErrorDescription | null>(null);
  const running = ref(false);
  const currentSessionId = ref<string | null>(null);

  let sessionsSeq = 0;
  let historySeq = 0;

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
    historySeq += 1;
    currentSessionId.value = null;
    historyItems.value = [];
    historyStatus.value = "idle";
    historyError.value = null;
    running.value = false;
  }

  return {
    sessions,
    sessionsStatus,
    sessionsError,
    historyItems,
    historyStatus,
    historyError,
    running,
    currentSessionId,
    loadSessions,
    loadHistory,
    clearHistory,
  };
}
