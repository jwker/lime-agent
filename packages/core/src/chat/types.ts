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

export type ChatEvent =
  | {
      type: "turn_start";
      runId: string;
      sessionId: string;
      userItem: Extract<DisplayItem, { type: "user_message" }>;
    }
  | { type: "item_start"; item: DisplayItem }
  | { type: "item_delta"; itemId: string; delta: string }
  | { type: "item_end"; item: DisplayItem }
  | { type: "error"; item: Extract<DisplayItem, { type: "error" }> }
  | {
      type: "turn_end";
      runId: string;
      status: "completed" | "cancelled" | "failed";
    };

export interface ReadHistoryInput {
  agentId: string;
  sessionId: string;
  sessionPath?: string;
  sessionDir: string;
  cwd: string;
}

export interface HistoryPage {
  items: DisplayItem[];
}

export interface ChatDriver {
  readHistory(input: ReadHistoryInput): Promise<HistoryPage>;
}
