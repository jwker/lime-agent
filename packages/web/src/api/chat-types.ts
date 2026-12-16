export interface ChatSessionSummary {
  id: string;
  name: string;
  createdAt: string;
}

export interface ChatSessionsResponse {
  sessions: ChatSessionSummary[];
}

export type DisplayItem =
  | {
      type: "user_message";
      id: string;
      text: string;
      createdAt: string;
    }
  | {
      type: "assistant_message";
      id: string;
      text: string;
      createdAt?: string;
    }
  | { type: "thinking"; id: string; text: string }
  | {
      type: "tool_call";
      id: string;
      name: string;
      status: "running" | "completed" | "failed";
      input?: string;
      output?: string;
      startedAt?: string;
      endedAt?: string;
    }
  | { type: "error"; id: string; message: string; code?: string };

export interface ChatHistoryResponse {
  items: DisplayItem[];
  nextCursor?: string;
  running: boolean;
}

export type ChatLoadStatus = "idle" | "loading" | "ready" | "error";
