import type { AgentConfig } from "../config.js";
import type { CoreContext } from "../context.js";
import type { ResolvedRunContext } from "../run-context.js";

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

export type ChatTurnStatus = Extract<
  ChatEvent,
  { type: "turn_end" }
>["status"];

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

export interface CreateTurnInput {
  ctx: CoreContext;
  runId: string;
  agentId: string;
  sessionId: string;
  sessionPath?: string;
  sessionDir: string;
  cwd: string;
  message: string;
  userItem: UserMessageItem;
  config: AgentConfig;
  runContext: ResolvedRunContext;
  env?: NodeJS.ProcessEnv;
  userConfigDir?: string;
}

export interface ChatTurnHandle {
  abort(): Promise<void>;
  done: Promise<void>;
}

export interface ChatDriver {
  readHistory(input: ReadHistoryInput): Promise<HistoryPage>;
  createTurn(
    input: CreateTurnInput,
    listener: (event: ChatEvent) => void,
  ): Promise<ChatTurnHandle>;
}
