import { loadAgent, type AgentConfig } from "../config.js";
import type { CoreContext } from "../context.js";
import { isDirectModelAgentId } from "../builtin-agents.js";
import { listAgents } from "../create.js";
import { listDirectSessions } from "../direct-model/store.js";
import { LimeError, errorMessage } from "../errors.js";
import { directModelDir, directModelSessionsDir } from "../paths.js";
import { resolveRunContext, type ResolvedRunContext } from "../run-context.js";
import {
  listSessions,
  parseSessionFile,
  validateSessionId,
  type SessionNameSource,
  type SessionSummary,
} from "../sessions.js";
import { loadPiSdk } from "./pi-sdk.js";
import { sanitizeChatErrorMessage } from "./sanitize.js";
import type { ChatDriver, DisplayItem, HistoryPage } from "./types.js";

export const DEFAULT_HISTORY_LIMIT = 50;
export const MAX_HISTORY_LIMIT = 100;
export const SESSION_NAME_MAX_LENGTH = 80;

export interface ChatSessionSummary {
  id: string;
  name: string;
  nameSource: SessionNameSource;
  createdAt: string;
  running: boolean;
}

export interface CrossAgentChatSessionSummary extends ChatSessionSummary {
  agent: {
    id: string;
    name: string;
    icon?: string;
  };
}

export interface ChatSessionQueryOptions {
  isRunning?: (agentId: string, sessionId: string) => boolean;
}

export interface ChatHistoryResult {
  items: DisplayItem[];
  nextCursor?: string;
  running: boolean;
}

export async function listChatSessions(
  ctx: CoreContext,
  agentId: string,
  options: ChatSessionQueryOptions = {},
): Promise<ChatSessionSummary[]> {
  const { workspace } = await resolveChatWorkspace(ctx, agentId);
  const sessions = await listScopedSessions(ctx, agentId, workspace);
  return sessions.map((session) =>
    toChatSessionSummary(
      session,
      options.isRunning?.(agentId, session.id) ?? false,
    ),
  );
}

function toChatSessionSummary(
  session: SessionSummary,
  running: boolean,
): ChatSessionSummary {
  return {
    id: session.id,
    name: session.name ?? session.id,
    nameSource: session.nameSource,
    createdAt: session.createdAt,
    running,
  };
}

export function normalizeSessionName(raw: string): string {
  const normalized = raw.replace(/\s+/gu, " ").trim();
  const length = [...normalized].length;
  if (length === 0) {
    throw new LimeError("会话名称不能为空。", {
      code: "INVALID_SESSION_NAME",
      hint: "会话名称去除首尾空白后至少需要 1 个字符，最多 80 个字符。",
    });
  }
  if (length > SESSION_NAME_MAX_LENGTH) {
    throw new LimeError(
      `会话名称过长：最多 ${SESSION_NAME_MAX_LENGTH} 个字符。`,
      {
        code: "INVALID_SESSION_NAME",
        hint: `请将会话名称缩短到 ${SESSION_NAME_MAX_LENGTH} 个字符以内。`,
      },
    );
  }
  return normalized;
}

export interface RenameChatSessionInput {
  ctx: CoreContext;
  agentId: string;
  sessionId: string;
  name: string | null;
  isRunning?: (agentId: string, sessionId: string) => boolean;
}

export async function renameChatSession(
  input: RenameChatSessionInput,
): Promise<ChatSessionSummary> {
  const normalized = input.name === null ? null : normalizeSessionName(input.name);
  const resolved = await resolveChatSession(
    input.ctx,
    input.agentId,
    input.sessionId,
  );
  try {
    const sdk = await loadPiSdk();
    const manager = sdk.SessionManager.open(
      resolved.sessionPath,
      resolved.sessionDir,
      resolved.workspace,
    );
    manager.appendSessionInfo(normalized ?? "");
  } catch (error) {
    throw new LimeError(
      `保存会话名称失败：${sanitizeChatErrorMessage(errorMessage(error), {
        paths: [
          resolved.sessionPath,
          resolved.sessionDir,
          resolved.workspace,
        ],
        env: process.env,
      })}`,
      {
        code: "RENAME_CHAT_SESSION_FAILED",
        hint: "检查会话文件是否可写且完整。",
        cause: error,
      },
    );
  }
  const updated = await parseSessionFile(resolved.sessionPath);
  if (updated === undefined) {
    throw new LimeError("保存会话名称后无法重新读取会话。", {
      code: "RENAME_CHAT_SESSION_FAILED",
      hint: "检查会话文件是否完整且可读。",
    });
  }
  return toChatSessionSummary(
    updated,
    input.isRunning?.(input.agentId, input.sessionId) ?? false,
  );
}

export async function listAllChatSessions(
  ctx: CoreContext,
  options: ChatSessionQueryOptions = {},
): Promise<CrossAgentChatSessionSummary[]> {
  const agents = await listAgents(ctx);
  const sessions: CrossAgentChatSessionSummary[] = [];
  for (const agent of agents) {
    let agentSessions: ChatSessionSummary[];
    try {
      agentSessions = await listChatSessions(ctx, agent.id, options);
    } catch (error) {
      if (error instanceof LimeError && error.code === "AGENT_NOT_FOUND") {
        continue;
      }
      throw error;
    }
    for (const session of agentSessions) {
      sessions.push({
        ...session,
        agent: {
          id: agent.id,
          name: agent.name,
          ...(agent.icon === undefined ? {} : { icon: agent.icon }),
        },
      });
    }
  }
  sessions.sort((a, b) => {
    if (a.createdAt !== b.createdAt) {
      return a.createdAt < b.createdAt ? 1 : -1;
    }
    if (a.agent.id !== b.agent.id) {
      return a.agent.id < b.agent.id ? -1 : 1;
    }
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
  return sessions;
}

export interface ResolvedChatSession {
  workspace: string;
  sessionDir: string;
  sessionPath: string;
}

export interface ChatScope {
  config: AgentConfig;
  runContext: ResolvedRunContext;
  workspace: string;
  sessionDir: string;
}

export async function loadChatScope(
  ctx: CoreContext,
  agentId: string,
): Promise<ChatScope> {
  const loaded = await loadAgent(ctx, agentId);
  const runContext = await resolveRunContext(ctx, agentId);
  return {
    config: loaded.config,
    runContext,
    workspace: runContext.workingDirectory,
    sessionDir: runContext.sessionDir,
  };
}

export function findChatSession(
  sessions: readonly SessionSummary[],
  sessionId: string,
): SessionSummary {
  const session = sessions.find((entry) => entry.id === sessionId);
  if (session === undefined) {
    throw sessionNotFound(sessionId);
  }
  return session;
}

export async function resolveChatSession(
  ctx: CoreContext,
  agentId: string,
  sessionId: string,
): Promise<ResolvedChatSession> {
  const { workspace, sessionDir } = await resolveChatWorkspace(ctx, agentId);
  validateSessionId(sessionId);
  const sessions = await listScopedSessions(ctx, agentId, workspace);
  const session = findChatSession(sessions, sessionId);
  return { workspace, sessionDir, sessionPath: session.path };
}

async function listScopedSessions(
  ctx: CoreContext,
  agentId: string,
  workspace: string,
): Promise<SessionSummary[]> {
  if (isDirectModelAgentId(agentId)) {
    return listDirectSessions(ctx);
  }
  return listSessions(ctx, agentId, { cwd: workspace });
}

export function sessionNotFound(sessionId: string): LimeError {
  return new LimeError(`会话不存在：${sessionId}。`, {
    code: "CHAT_SESSION_NOT_FOUND",
    hint: "检查会话 id 是否属于当前 Agent 的 workspace 目录作用域。",
  });
}

export function normalizeHistoryLimit(limit: number | undefined): number {
  const resolved = limit ?? DEFAULT_HISTORY_LIMIT;
  if (!Number.isInteger(resolved) || resolved < 1) {
    throw new LimeError("历史条数限制非法。", {
      code: "INVALID_HISTORY_LIMIT",
      hint: "limit 必须是大于等于 1 的整数。",
    });
  }
  return Math.min(resolved, MAX_HISTORY_LIMIT);
}

export function paginateHistory(
  items: DisplayItem[],
  options: { before?: string; limit?: number } = {},
): { items: DisplayItem[]; nextCursor?: string } {
  const limit = normalizeHistoryLimit(options.limit);
  let end = items.length;
  if (options.before !== undefined) {
    const beforeId = decodeHistoryCursor(options.before);
    const index = items.findIndex((item) => item.id === beforeId);
    if (index === -1) {
      throw invalidHistoryCursor();
    }
    end = index;
  }

  const start = Math.max(0, end - limit);
  const page = items.slice(start, end);
  if (start === 0) {
    return { items: page };
  }
  return { items: page, nextCursor: encodeHistoryCursor(items[start]!.id) };
}

export async function readChatHistory(input: {
  ctx: CoreContext;
  agentId: string;
  sessionId: string;
  driver: ChatDriver;
  before?: string;
  limit?: number;
  isRunning?: (agentId: string, sessionId: string) => boolean;
}): Promise<ChatHistoryResult> {
  normalizeHistoryLimit(input.limit);
  if (input.before !== undefined) {
    decodeHistoryCursor(input.before);
  }
  validateSessionId(input.sessionId);
  const running = input.isRunning?.(input.agentId, input.sessionId) ?? false;
  let resolved: ResolvedChatSession;
  try {
    resolved = await resolveChatSession(
      input.ctx,
      input.agentId,
      input.sessionId,
    );
  } catch (error) {
    if (
      running &&
      error instanceof LimeError &&
      error.code === "CHAT_SESSION_NOT_FOUND"
    ) {
      return { items: [], running: true };
    }
    throw error;
  }
  const page: HistoryPage = await input.driver.readHistory({
    agentId: input.agentId,
    sessionId: input.sessionId,
    sessionPath: resolved.sessionPath,
    sessionDir: resolved.sessionDir,
    cwd: resolved.workspace,
  });
  return {
    ...paginateHistory(page.items, {
      ...(input.before === undefined ? {} : { before: input.before }),
      ...(input.limit === undefined ? {} : { limit: input.limit }),
    }),
    running,
  };
}

export async function resolveChatWorkspace(
  ctx: CoreContext,
  agentId: string,
): Promise<{ workspace: string; sessionDir: string }> {
  if (isDirectModelAgentId(agentId)) {
    return {
      workspace: directModelDir(ctx),
      sessionDir: directModelSessionsDir(ctx),
    };
  }
  const { workspace, sessionDir } = await loadChatScope(ctx, agentId);
  return { workspace, sessionDir };
}

function encodeHistoryCursor(itemId: string): string {
  return Buffer.from(
    JSON.stringify({ v: 1, before: itemId }),
    "utf8",
  ).toString("base64url");
}

function decodeHistoryCursor(cursor: string): string {
  try {
    const decoded = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed = JSON.parse(decoded) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      (parsed as { v?: unknown }).v === 1 &&
      typeof (parsed as { before?: unknown }).before === "string" &&
      (parsed as { before: string }).before.length > 0
    ) {
      return (parsed as { before: string }).before;
    }
  } catch {
    // 落到统一的游标错误。
  }
  throw invalidHistoryCursor();
}

function invalidHistoryCursor(): LimeError {
  return new LimeError("历史游标非法。", {
    code: "INVALID_HISTORY_CURSOR",
    hint: "使用历史接口上一次返回的 nextCursor。",
  });
}
