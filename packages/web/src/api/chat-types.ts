import type { AgentTarget } from "./types.js";

export type SessionNameSource = "custom" | "default";

export interface ChatSessionSummary {
  id: string;
  name: string;
  nameSource: SessionNameSource;
  createdAt: string;
  running: boolean;
  agent: AgentTarget;
}

export interface ChatSessionsResponse {
  sessions: ChatSessionSummary[];
}

export interface ChatTrashItem {
  agent: AgentTarget;
  sessionId: string;
  name: string;
  deletedAt: string;
}

export interface ChatTrashResponse {
  items: ChatTrashItem[];
}

export interface RenameChatSessionResponse {
  session: {
    id: string;
    name: string;
    nameSource?: string;
    createdAt?: string;
    running?: boolean;
  };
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
  model?: string;
  modelAvailable?: boolean;
}

export interface DirectModelDefaultsResponse {
  model?: string;
}

export type ChatTreeNodeKind =
  | "user_message"
  | "assistant_message"
  | "process"
  | "branch_summary"
  | "compaction";

export interface ChatTreeNode {
  entryId: string;
  kind: ChatTreeNodeKind;
  text: string;
  title?: string;
  createdAt?: string;
  isActive: boolean;
  isCurrent: boolean;
  children: ChatTreeNode[];
}

export interface ChatTreeResponse {
  roots: ChatTreeNode[];
  activeLeafId: string | null;
}

export interface NavigateChatTreeResponse {
  editorText?: string;
}

export interface ChatBranchSessionSummary {
  id: string;
  name: string;
  nameSource: SessionNameSource;
  createdAt: string;
  running: boolean;
}

export interface ForkChatSessionResponse {
  editorText: string;
  session?: ChatBranchSessionSummary;
  draft?: {
    sourceSessionId: string;
    sessionName: string;
  };
}

export interface CloneChatSessionResponse {
  session: ChatBranchSessionSummary;
}

export interface DirectModelUpdateResponse {
  model: string;
  modelAvailable: boolean;
}

export type ChatLoadStatus = "idle" | "loading" | "ready" | "error";

export type UserMessageItem = Extract<DisplayItem, { type: "user_message" }>;
export type ErrorDisplayItem = Extract<DisplayItem, { type: "error" }>;

export type ChatEvent =
  | {
      type: "turn_start";
      runId: string;
      sessionId: string;
      userItem: UserMessageItem;
      model?: string;
    }
  | { type: "item_start"; item: DisplayItem }
  | { type: "item_delta"; itemId: string; delta: string }
  | { type: "item_end"; item: DisplayItem }
  | { type: "error"; item: ErrorDisplayItem }
  | {
      type: "turn_end";
      runId: string;
      status: "completed" | "cancelled" | "failed";
    };
