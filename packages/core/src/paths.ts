import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { isBuiltInAgentId } from "./builtin-agents.js";
import type { CoreContext } from "./context.js";
import { LimeError, errorMessage } from "./errors.js";

const AGENT_SUBDIRS = [
  "sessions",
  "workspace",
  "extensions",
  "skills",
  "library",
  "memory",
  "logs",
] as const;

const FORBIDDEN_PATH_SEGMENT_RE = /[/\\\0]/;

export const DEFAULT_TEMP_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * 生成本地时间的 YYYYMMDDHHMMSS，用于临时目录、备份和归档目录命名。
 */
export function localTimestamp(date: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join("");
}

export function agentsDir(ctx: CoreContext): string {
  return join(ctx.root, "agents");
}

export function trashDir(ctx: CoreContext): string {
  return join(ctx.root, ".trash");
}

export function sharedDir(ctx: CoreContext): string {
  return join(ctx.root, "shared");
}

export function agentDir(ctx: CoreContext, id: string): string {
  assertSafePathSegment(id);
  const base = agentsDir(ctx);
  const target = join(base, id);
  const rel = relative(base, target);
  if (rel === "" || isAbsolute(rel) || rel === ".." || rel.startsWith(`..${sep}`)) {
    throw new LimeError(`非法的 Agent 目录名：${JSON.stringify(id)}。`, {
      code: "INVALID_AGENT_PATH_SEGMENT",
      hint: "Agent id 不能解析到 agents/ 目录之外。",
    });
  }
  return target;
}

export function workspaceDir(ctx: CoreContext, id: string): string {
  return join(agentDir(ctx, id), "workspace");
}

export function sessionsDir(ctx: CoreContext, id: string): string {
  return join(agentDir(ctx, id), "sessions");
}

export function logsDir(ctx: CoreContext, id: string): string {
  return join(agentDir(ctx, id), "logs");
}

export function directModelDir(ctx: CoreContext): string {
  return join(ctx.root, "direct-model");
}

export function directModelSessionsDir(ctx: CoreContext): string {
  return join(directModelDir(ctx), "sessions");
}

export function directModelLogsDir(ctx: CoreContext): string {
  return join(directModelDir(ctx), "logs");
}

export function extensionsDir(ctx: CoreContext, id: string): string {
  return join(agentDir(ctx, id), "extensions");
}

export function skillsDir(ctx: CoreContext, id: string): string {
  return join(agentDir(ctx, id), "skills");
}

export function libraryDir(ctx: CoreContext, id: string): string {
  return join(agentDir(ctx, id), "library");
}

export function memoryDir(ctx: CoreContext, id: string): string {
  return join(agentDir(ctx, id), "memory");
}

/**
 * 拒绝不能安全作为单级目录名的 id。
 *
 * 这里只做路径层兜底，完整的 id 正则和保留字校验在 config.ts 的
 * `validateAgentId` 中。
 */
export function assertSafePathSegment(id: string): void {
  if (
    typeof id !== "string" ||
    id.length === 0 ||
    id === "." ||
    id === ".." ||
    FORBIDDEN_PATH_SEGMENT_RE.test(id)
  ) {
    throw new LimeError(`非法的 Agent 目录名：${JSON.stringify(id)}。`, {
      code: "INVALID_AGENT_PATH_SEGMENT",
      hint: "Agent id 不能为空，不能是 . 或 ..，也不能包含路径分隔符或 NUL 字符。",
    });
  }
}

/**
 * 判断 candidate 是否位于 base 内（含 base 本身）。
 *
 * 使用 `path.relative` 而不是字符串前缀比较，避免 `extensions2/` 被误判为在
 * `extensions/` 内。需要跟随符号链接时，调用方应先对两侧做 `realpath`。
 */
export function isInside(base: string, candidate: string): boolean {
  const rel = relative(resolve(base), resolve(candidate));
  return rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

export function isUserAgentDirectoryEntry(entry: {
  name: string;
  isDirectory(): boolean;
}): boolean {
  return (
    entry.isDirectory() &&
    !entry.name.startsWith(".") &&
    !isBuiltInAgentId(entry.name)
  );
}

export async function ensureRoot(ctx: CoreContext): Promise<void> {
  const dirs = [ctx.root, agentsDir(ctx), sharedDir(ctx), trashDir(ctx)];
  try {
    for (const dir of dirs) {
      await mkdir(dir, { recursive: true });
    }
  } catch (error) {
    throw new LimeError(
      `无法初始化数据目录 ${ctx.root}：${errorMessage(error)}`,
      {
        code: "ENSURE_ROOT_FAILED",
        hint: "检查 LIME_ROOT 是否指向可写目录；路径已存在但不是目录时也需要处理。",
        cause: error,
      },
    );
  }
}

export async function ensureDirs(ctx: CoreContext, id: string): Promise<void> {
  await ensureAgentDirsAt(agentDir(ctx, id));
}

export async function ensureAgentDirsAt(agentPath: string): Promise<void> {
  try {
    for (const name of AGENT_SUBDIRS) {
      await mkdir(join(agentPath, name), { recursive: true });
    }
  } catch (error) {
    throw new LimeError(
      `无法创建 Agent 目录结构 ${agentPath}：${errorMessage(error)}`,
      {
        code: "ENSURE_AGENT_DIRS_FAILED",
        hint: "检查目录是否可写，以及路径中是否存在同名文件。",
        cause: error,
      },
    );
  }
}

export interface CleanupStaleTempsOptions {
  now?: Date;
  ttlMs?: number;
}

/**
 * 清理进程异常退出留下的临时目录和临时配置文件。
 *
 * 清理属于维护操作，单个条目读取或删除失败不会阻止启动。
 */
export async function cleanupStaleAgentTemps(
  ctx: CoreContext,
  options: CleanupStaleTempsOptions = {},
): Promise<void> {
  const now = options.now ?? new Date();
  const ttlMs = options.ttlMs ?? DEFAULT_TEMP_TTL_MS;
  const cutoff = now.getTime() - ttlMs;
  const base = agentsDir(ctx);

  const entries = await safeReaddir(base);
  for (const entry of entries) {
    if (!entry.isDirectory()) {
      continue;
    }

    const entryPath = join(base, entry.name);
    if (entry.name.startsWith(".tmp-")) {
      await removeIfStale(entryPath, cutoff);
      continue;
    }
    if (!isUserAgentDirectoryEntry(entry)) {
      continue;
    }

    const agentEntries = await safeReaddir(entryPath);
    for (const child of agentEntries) {
      if (child.isFile() && child.name.startsWith(".agent.json.tmp-")) {
        await removeIfStale(join(entryPath, child.name), cutoff);
      }
    }
  }
}

/**
 * 清理同步时留下的过期 `.pi.bak-*` 备份目录。
 *
 * 同步先把旧 `.pi` 改名为备份再换上新目录，正常结束时备份保留用于回滚；
 * 超过 TTL 的备份由启动维护清理。和临时目录清理一样，单个条目失败不影响启动。
 */
export async function cleanupStaleBackups(
  ctx: CoreContext,
  options: CleanupStaleTempsOptions = {},
): Promise<void> {
  const now = options.now ?? new Date();
  const ttlMs = options.ttlMs ?? DEFAULT_TEMP_TTL_MS;
  const cutoff = now.getTime() - ttlMs;

  const agents = await safeReaddir(agentsDir(ctx));
  for (const agent of agents) {
    if (!isUserAgentDirectoryEntry(agent)) {
      continue;
    }

    const workspace = join(agentsDir(ctx), agent.name, "workspace");
    const entries = await safeReaddir(workspace);
    for (const entry of entries) {
      if (entry.isDirectory() && entry.name.startsWith(".pi.bak-")) {
        await removeIfStale(join(workspace, entry.name), cutoff);
      }
    }
  }
}

async function safeReaddir(path: string) {
  try {
    return await readdir(path, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function removeIfStale(target: string, cutoff: number): Promise<void> {
  try {
    const info = await lstat(target);
    if (info.mtimeMs >= cutoff) {
      return;
    }
    await rm(target, { recursive: true, force: true });
  } catch {
    // 条目可能在扫描和删除之间消失，或当前用户无权删除；留给下一次启动重试。
  }
}
