import { createHash, randomBytes } from "node:crypto";
import { realpathSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type { CoreContext } from "./context.js";
import { LimeError, errorMessage } from "./errors.js";
import { localTimestamp, sessionsDir, workspaceDir } from "./paths.js";

const SESSION_ID_RE = /^[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?$/;
const NAME_MAX_LENGTH = 80;

export type SessionNameSource = "custom" | "default";

export interface SessionSummary {
  id: string;
  name?: string;
  nameSource: SessionNameSource;
  createdAt: string;
  cwd: string;
  path: string;
}

export function sessionScopeDir(
  ctx: CoreContext,
  id: string,
  workingDirectory: string,
): string {
  const workspace = canonicalExistingPath(workspaceDir(ctx, id));
  const canonicalWorkingDirectory = canonicalExistingPath(workingDirectory);
  if (canonicalWorkingDirectory === workspace) {
    return sessionsDir(ctx, id);
  }

  const scopeKey = createHash("sha256")
    .update(canonicalWorkingDirectory)
    .digest("hex")
    .slice(0, 16);
  return join(sessionsDir(ctx, id), "scopes", scopeKey);
}

function canonicalExistingPath(path: string): string {
  const target = resolve(path);
  try {
    return realpathSync(target);
  } catch {
    return target;
  }
}

export function defaultSessionId(agentId: string): string {
  return `agent-${agentId}`;
}

export function validateSessionId(sessionId: string): void {
  if (!SESSION_ID_RE.test(sessionId)) {
    throw new LimeError(`会话 id 非法：${JSON.stringify(sessionId)}。`, {
      code: "INVALID_SESSION_ID",
      hint: "会话 id 只能包含字母、数字、点、下划线和连字符，且必须以字母或数字开头和结尾。",
    });
  }
}

export function newSessionId(
  agentId: string,
  existingIds: Iterable<string>,
  now: Date = new Date(),
): string {
  const existing = new Set(existingIds);
  const base = `agent-${agentId}-${localTimestamp(now)}`;
  if (!existing.has(base)) {
    return base;
  }

  for (let attempt = 0; attempt < 100; attempt += 1) {
    const candidate = `${base}-${randomHex4()}`;
    if (!existing.has(candidate)) {
      return candidate;
    }
  }

  return `${base}-${randomBytes(4).toString("hex")}`;
}

export async function listSessions(
  ctx: CoreContext,
  id: string,
  options: { cwd?: string } = {},
): Promise<SessionSummary[]> {
  const sessions: SessionSummary[] = [];
  if (options.cwd !== undefined) {
    const dir = sessionScopeDir(ctx, id, options.cwd);
    sessions.push(...(await listSessionsInDir(dir)));
  } else {
    const root = sessionsDir(ctx, id);
    sessions.push(...(await listSessionsInDir(root)));
    const scopesRoot = join(root, "scopes");
    for (const scopeDir of await listSubdirectories(scopesRoot)) {
      sessions.push(...(await listSessionsInDir(scopeDir)));
    }
  }

  sessions.sort(compareSessionSummaries);
  return sessions;
}

export async function listSessionsInDirectory(
  dir: string,
): Promise<SessionSummary[]> {
  const sessions = await listSessionsInDir(dir);
  sessions.sort(compareSessionSummaries);
  return sessions;
}

function compareSessionSummaries(
  a: SessionSummary,
  b: SessionSummary,
): number {
  if (a.createdAt !== b.createdAt) {
    return a.createdAt < b.createdAt ? 1 : -1;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

async function listSessionsInDir(dir: string): Promise<SessionSummary[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return [];
    }
    throw new LimeError(`读取会话列表失败：${errorMessage(error)}`, {
      code: "LIST_SESSIONS_FAILED",
      hint: "检查 Agent 的 sessions/ 目录是否可读。",
      cause: error,
    });
  }

  const sessions: SessionSummary[] = [];
  for (const entry of entries) {
    if (
      !entry.isFile() ||
      entry.name.startsWith(".") ||
      !entry.name.endsWith(".jsonl")
    ) {
      continue;
    }

    const session = await parseSessionFile(join(dir, entry.name));
    if (session !== undefined) {
      sessions.push(session);
    }
  }
  return sessions;
}

async function listSubdirectories(dir: string): Promise<string[]> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return [];
    }
    throw new LimeError(`读取会话列表失败：${errorMessage(error)}`, {
      code: "LIST_SESSIONS_FAILED",
      hint: "检查 Agent 的 sessions/ 目录是否可读。",
      cause: error,
    });
  }
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(dir, entry.name));
}

export async function parseSessionFile(
  path: string,
): Promise<SessionSummary | undefined> {
  let content: string;
  try {
    content = await readFile(path, "utf8");
  } catch {
    return undefined;
  }

  const lines = content.split(/\r?\n/);
  const header = parseJsonObject(lines[0]);
  if (
    header === undefined ||
    header.type !== "session" ||
    typeof header.id !== "string" ||
    header.id.length === 0 ||
    typeof header.timestamp !== "string" ||
    header.timestamp.length === 0
  ) {
    return undefined;
  }

  let infoName: string | undefined;
  let firstUserText: string | undefined;

  for (const line of lines) {
    const record = parseJsonObject(line);
    if (record === undefined) {
      continue;
    }

    if (record.type === "session_info") {
      const name = typeof record.name === "string" ? record.name.trim() : "";
      infoName = name.length > 0 ? name : undefined;
      continue;
    }

    if (
      firstUserText === undefined &&
      record.type === "message" &&
      isPlainObject(record.message) &&
      record.message.role === "user"
    ) {
      const text = messageText(record.message.content);
      if (text.length > 0) {
        firstUserText = truncateName(text);
      }
    }
  }

  return {
    id: header.id,
    name: infoName ?? firstUserText ?? fallbackName(path),
    nameSource: infoName === undefined ? "default" : "custom",
    createdAt: header.timestamp,
    cwd: typeof header.cwd === "string" ? header.cwd : "",
    path,
  };
}

function messageText(content: unknown): string {
  if (typeof content === "string") {
    return normalizeText(content);
  }
  if (!Array.isArray(content)) {
    return "";
  }

  const parts: string[] = [];
  for (const item of content) {
    if (typeof item === "string") {
      parts.push(item);
      continue;
    }
    if (isPlainObject(item) && typeof item.text === "string") {
      parts.push(item.text);
    }
  }
  return normalizeText(parts.join(" "));
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function truncateName(value: string): string {
  if (value.length <= NAME_MAX_LENGTH) {
    return value;
  }
  return `${value.slice(0, NAME_MAX_LENGTH - 1)}…`;
}

function fallbackName(path: string): string {
  const name = basename(path);
  return name.endsWith(".jsonl") ? name.slice(0, -".jsonl".length) : name;
}

function randomHex4(): string {
  return randomBytes(2).toString("hex");
}

function parseJsonObject(line: string | undefined): Record<string, unknown> | undefined {
  if (line === undefined || line.trim().length === 0) {
    return undefined;
  }
  try {
    const value = JSON.parse(line) as unknown;
    return isPlainObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}
