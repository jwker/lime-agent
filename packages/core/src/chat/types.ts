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
  parentSessionPath?: string;
  sessionName?: string;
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

export interface ChatTreeResult {
  roots: ChatTreeNode[];
  activeLeafId: string | null;
}

export interface BranchSessionInput {
  ctx: CoreContext;
  agentId: string;
  sessionId: string;
  sessionPath: string;
  sessionDir: string;
  cwd: string;
  config: AgentConfig;
  runContext: ResolvedRunContext;
  env?: NodeJS.ProcessEnv;
  userConfigDir?: string;
}

export interface ReadTreeInput extends BranchSessionInput {
  showProcess: boolean;
}

export interface NavigateTreeInput extends BranchSessionInput {
  entryId: string;
  summarize: boolean;
}

export interface NavigateTreeResult {
  editorText?: string;
}

export interface ForkSessionInput {
  sessionPath: string;
  sessionDir: string;
  cwd: string;
  entryId: string;
  sessionName: string;
}

export interface ForkSessionResult {
  editorText: string;
  created?: {
    sessionPath: string;
    sessionId: string;
  };
}

export interface CloneSessionInput {
  sessionPath: string;
  sessionDir: string;
  cwd: string;
  sessionName: string;
}

export interface CloneSessionResult {
  sessionPath: string;
  sessionId: string;
}

export interface ChatBranchSessionSummary {
  id: string;
  name: string;
  nameSource: "custom" | "default";
  createdAt: string;
  running: boolean;
}

export interface ForkChatSessionResult {
  editorText: string;
  session?: ChatBranchSessionSummary;
  draft?: {
    sourceSessionId: string;
    sessionName: string;
  };
}

export interface CloneChatSessionResult {
  session: ChatBranchSessionSummary;
}

export interface ChatDriver {
  readHistory(input: ReadHistoryInput): Promise<HistoryPage>;
  createTurn(
    input: CreateTurnInput,
    listener: (event: ChatEvent) => void,
  ): Promise<ChatTurnHandle>;
  readTree?(input: ReadTreeInput): Promise<ChatTreeResult>;
  navigateTree?(input: NavigateTreeInput): Promise<NavigateTreeResult>;
  forkSession?(input: ForkSessionInput): Promise<ForkSessionResult>;
  cloneSession?(input: CloneSessionInput): Promise<CloneSessionResult>;
}
