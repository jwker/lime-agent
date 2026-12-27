import { randomBytes } from "node:crypto";
import { mkdir, readdir, rename, stat, unlink } from "node:fs/promises";
import { basename, join } from "node:path";
import type { CoreContext } from "../context.js";
import { listAgents } from "../create.js";
import { LimeError, errorMessage } from "../errors.js";
import { localTimestamp } from "../paths.js";
import {
  listSessionsInDirectory,
  parseSessionFile,
  validateSessionId,
  type SessionSummary,
} from "../sessions.js";
import {
  resolveChatSession,
  resolveChatWorkspace,
  sessionNotFound,
} from "./history.js";

export const CHAT_SESSION_TRASH_DIR = ".trash";

const TRASH_FILENAME_RE = /^(\d{14})(?:-[0-9a-f]{4})?_(.+\.jsonl)$/;

export interface ChatTrashItem {
  agent: {
    id: string;
    name: string;
    icon?: string;
  };
  sessionId: string;
  name: string;
  deletedAt: string;
}

export interface ArchiveChatSessionInput {
  ctx: CoreContext;
  agentId: string;
  sessionId: string;
  now?: Date;
}

export function chatSessionTrashDir(sessionDir: string): string {
  return join(sessionDir, CHAT_SESSION_TRASH_DIR);
}

export async function archiveChatSession(
  input: ArchiveChatSessionInput,
): Promise<void> {
  const resolved = await resolveChatSession(
    input.ctx,
    input.agentId,
    input.sessionId,
  );
  const trashDir = chatSessionTrashDir(resolved.sessionDir);
  try {
    await mkdir(trashDir, { recursive: true });
    const destination = await uniqueTrashPath(
      trashDir,
      basename(resolved.sessionPath),
      input.now ?? new Date(),
    );
    await rename(resolved.sessionPath, destination);
  } catch (error) {
    throw new LimeError(`删除会话失败：${errorMessage(error)}`, {
      code: "DELETE_CHAT_SESSION_FAILED",
      hint: "检查会话文件和 sessions/.trash/ 目录是否可写。",
      cause: error,
    });
  }
}

export async function listChatTrash(
  ctx: CoreContext,
): Promise<ChatTrashItem[]> {
  const agents = await listAgents(ctx);
  const items: ChatTrashItem[] = [];
  for (const agent of agents) {
    const workspaceInfo = await safeResolveWorkspace(ctx, agent.id);
    if (workspaceInfo === undefined) continue;
    const entries = await readTrashEntries(
      chatSessionTrashDir(workspaceInfo.sessionDir),
    );
    for (const entry of entries) {
      items.push({
        agent: {
          id: agent.id,
          name: agent.name,
          ...(agent.icon === undefined ? {} : { icon: agent.icon }),
        },
        sessionId: entry.session.id,
        name: trashSessionName(entry),
        deletedAt: entry.deletedAt,
      });
    }
  }
  items.sort((a, b) => {
    if (a.deletedAt !== b.deletedAt) {
      return a.deletedAt < b.deletedAt ? 1 : -1;
    }
    if (a.sessionId !== b.sessionId) {
      return a.sessionId < b.sessionId ? -1 : 1;
    }
    return a.agent.id < b.agent.id ? -1 : a.agent.id > b.agent.id ? 1 : 0;
  });
  return items;
}

export interface RestoreChatSessionInput {
  ctx: CoreContext;
  agentId: string;
  sessionId: string;
}

export async function restoreChatSession(
  input: RestoreChatSessionInput,
): Promise<void> {
  validateSessionId(input.sessionId);
  const { sessionDir } = await resolveChatWorkspace(input.ctx, input.agentId);
  const trashDir = chatSessionTrashDir(sessionDir);
  const entries = await readTrashEntries(trashDir);
  const entry = entries.find(
    (candidate) => candidate.session.id === input.sessionId,
  );
  if (entry === undefined) {
    throw sessionNotFound(input.sessionId);
  }

  const existing = await listSessionsInDirectory(sessionDir);
  if (existing.some((session) => session.id === input.sessionId)) {
    throw sessionConflict(input.sessionId);
  }

  try {
    await mkdir(sessionDir, { recursive: true });
    const destination = await uniqueRestorePath(
      sessionDir,
      entry.originalFilename,
    );
    await rename(entry.path, destination);
  } catch (error) {
    throw new LimeError(`恢复会话失败：${errorMessage(error)}`, {
      code: "RESTORE_CHAT_SESSION_FAILED",
      hint: "检查 sessions/ 和 sessions/.trash/ 目录是否可写。",
      cause: error,
    });
  }
}

export async function permanentDeleteChatSession(input: {
  ctx: CoreContext;
  agentId: string;
  sessionId: string;
}): Promise<void> {
  validateSessionId(input.sessionId);
  const { sessionDir } = await resolveChatWorkspace(input.ctx, input.agentId);
  const trashDir = chatSessionTrashDir(sessionDir);
  const entries = await readTrashEntries(trashDir);
  const entry = entries.find(
    (candidate) => candidate.session.id === input.sessionId,
  );
  if (entry === undefined) {
    throw sessionNotFound(input.sessionId);
  }
  try {
    await unlink(entry.path);
  } catch (error) {
    throw new LimeError(`永久删除会话失败：${errorMessage(error)}`, {
      code: "DELETE_CHAT_SESSION_FAILED",
      hint: "检查 sessions/.trash/ 目录是否可写。",
      cause: error,
    });
  }
}

export async function clearChatTrash(ctx: CoreContext): Promise<void> {
  const agents = await listAgents(ctx);
  for (const agent of agents) {
    const workspaceInfo = await safeResolveWorkspace(ctx, agent.id);
    if (workspaceInfo === undefined) continue;
    const trashDir = chatSessionTrashDir(workspaceInfo.sessionDir);
    let entries;
    try {
      entries = await readdir(trashDir, { withFileTypes: true });
    } catch (error) {
      if (isErrno(error, "ENOENT")) continue;
      throw new LimeError(`清空回收站失败：${errorMessage(error)}`, {
        code: "CLEAR_CHAT_TRASH_FAILED",
        hint: "检查 sessions/.trash/ 目录是否可读。",
        cause: error,
      });
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      try {
        await unlink(join(trashDir, entry.name));
      } catch (error) {
        if (isErrno(error, "ENOENT")) continue;
        throw new LimeError(`清空回收站失败：${errorMessage(error)}`, {
          code: "CLEAR_CHAT_TRASH_FAILED",
          hint: "检查 sessions/.trash/ 目录是否可写。",
          cause: error,
        });
      }
    }
  }
}

interface TrashEntry {
  path: string;
  originalFilename: string;
  deletedAt: string;
  session: SessionSummary;
}

async function readTrashEntries(trashDir: string): Promise<TrashEntry[]> {
  let entries;
  try {
    entries = await readdir(trashDir, { withFileTypes: true });
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return [];
    }
    throw new LimeError(`读取回收站失败：${errorMessage(error)}`, {
      code: "LIST_CHAT_TRASH_FAILED",
      hint: "检查 sessions/.trash/ 目录是否可读。",
      cause: error,
    });
  }

  const result: TrashEntry[] = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
    const match = TRASH_FILENAME_RE.exec(entry.name);
    if (match === null) continue;
    const path = join(trashDir, entry.name);
    const session = await parseSessionFile(path);
    if (session === undefined) continue;
    const deletedAt = deletedAtFromTimestamp(match[1]!);
    if (deletedAt === undefined) continue;
    result.push({
      path,
      originalFilename: match[2]!,
      deletedAt,
      session,
    });
  }
  return result;
}

function deletedAtFromTimestamp(timestamp: string): string | undefined {
  const date = new Date(
    Number(timestamp.slice(0, 4)),
    Number(timestamp.slice(4, 6)) - 1,
    Number(timestamp.slice(6, 8)),
    Number(timestamp.slice(8, 10)),
    Number(timestamp.slice(10, 12)),
    Number(timestamp.slice(12, 14)),
  );
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

function trashSessionName(entry: TrashEntry): string {
  const trashBase = basename(entry.path, ".jsonl");
  if (entry.session.name === trashBase) {
    return basename(entry.originalFilename, ".jsonl");
  }
  return entry.session.name ?? entry.session.id;
}

async function uniqueTrashPath(
  trashDir: string,
  originalFilename: string,
  now: Date,
): Promise<string> {
  const prefix = localTimestamp(now);
  const first = join(trashDir, `${prefix}_${originalFilename}`);
  if (!(await pathExists(first))) {
    return first;
  }
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const suffix = randomBytes(2).toString("hex");
    const candidate = join(trashDir, `${prefix}-${suffix}_${originalFilename}`);
    if (!(await pathExists(candidate))) {
      return candidate;
    }
  }
  throw new LimeError("回收站文件名冲突。", {
    code: "DELETE_CHAT_SESSION_FAILED",
    hint: "请稍后重试。",
  });
}

async function uniqueRestorePath(
  sessionDir: string,
  originalFilename: string,
): Promise<string> {
  const first = join(sessionDir, originalFilename);
  if (!(await pathExists(first))) {
    return first;
  }
  const base = originalFilename.endsWith(".jsonl")
    ? originalFilename.slice(0, -".jsonl".length)
    : originalFilename;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const suffix = randomBytes(2).toString("hex");
    const candidate = join(sessionDir, `${base}-${suffix}.jsonl`);
    if (!(await pathExists(candidate))) {
      return candidate;
    }
  }
  throw new LimeError("恢复会话时文件名冲突。", {
    code: "RESTORE_CHAT_SESSION_FAILED",
    hint: "请检查 sessions/ 目录后重试。",
  });
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (isErrno(error, "ENOENT")) return false;
    throw error;
  }
}

async function safeResolveWorkspace(
  ctx: CoreContext,
  agentId: string,
): Promise<{ workspace: string; sessionDir: string } | undefined> {
  try {
    return await resolveChatWorkspace(ctx, agentId);
  } catch (error) {
    if (error instanceof LimeError && error.code === "AGENT_NOT_FOUND") {
      return undefined;
    }
    throw error;
  }
}

function sessionConflict(sessionId: string): LimeError {
  return new LimeError(`会话已存在：${sessionId}。`, {
    code: "CHAT_SESSION_CONFLICT",
    hint: "目标会话目录中已有相同会话标识的会话；请先处理该会话或永久删除该回收项。",
  });
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}
