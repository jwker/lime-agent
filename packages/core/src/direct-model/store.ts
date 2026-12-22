import { randomUUID } from "node:crypto";
import { appendFile, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { CoreContext } from "../context.js";
import { LimeError, errorMessage } from "../errors.js";
import {
  directModelDir,
  directModelLogsDir,
  directModelSessionsDir,
} from "../paths.js";
import {
  listSessionsInDirectory,
  validateSessionId,
  type SessionSummary,
} from "../sessions.js";
import type { DisplayItem } from "../chat/types.js";
import type { DirectModelContextMessage } from "./runtime.js";

export interface DirectTurnStatus {
  runId: string;
  status: "completed" | "failed" | "cancelled";
}

export async function ensureDirectModelDirs(ctx: CoreContext): Promise<void> {
  try {
    await mkdir(directModelSessionsDir(ctx), { recursive: true });
    await mkdir(directModelLogsDir(ctx), { recursive: true });
  } catch (error) {
    throw new LimeError(
      `无法初始化直连模型数据目录：${directModelDir(ctx)}：${errorMessage(error)}`,
      {
        code: "ENSURE_DIRECT_MODEL_DIRS_FAILED",
        hint: "检查数据目录是否可写，以及路径中是否存在同名文件。",
        cause: error,
      },
    );
  }
}

export function directSessionFilePath(
  ctx: CoreContext,
  sessionId: string,
): string {
  validateSessionId(sessionId);
  return join(directModelSessionsDir(ctx), `${sessionId}.jsonl`);
}

export async function createDirectSessionFile(
  ctx: CoreContext,
  sessionId: string,
  now: Date = new Date(),
): Promise<string> {
  await ensureDirectModelDirs(ctx);
  const path = directSessionFilePath(ctx, sessionId);
  const header = {
    type: "session",
    version: 3,
    id: sessionId,
    timestamp: now.toISOString(),
    cwd: directModelDir(ctx),
  };
  try {
    await writeFile(path, `${JSON.stringify(header)}\n`, {
      encoding: "utf8",
      flag: "wx",
    });
  } catch (error) {
    throw new LimeError(
      `创建直连会话文件失败：${path}：${errorMessage(error)}`,
      {
        code: "CREATE_DIRECT_SESSION_FAILED",
        hint: "检查直连模型数据目录是否可写，以及会话 id 是否已存在。",
        cause: error,
      },
    );
  }
  return path;
}

export async function listDirectSessions(
  ctx: CoreContext,
): Promise<SessionSummary[]> {
  return listSessionsInDirectory(directModelSessionsDir(ctx));
}

export async function appendDirectModelSelection(
  sessionPath: string,
  model: string,
): Promise<{ id: string; timestamp: string }> {
  return appendDirectEntry(sessionPath, {
    type: "custom",
    customType: "lime.direct.model",
    data: { model },
  });
}

export async function readDirectSessionModel(
  sessionPath: string,
): Promise<string | undefined> {
  const entries = await readEntries(sessionPath);
  let model: string | undefined;
  for (const entry of entries) {
    if (
      entry.type !== "custom" ||
      entry.customType !== "lime.direct.model" ||
      !isObject(entry.data)
    ) {
      continue;
    }
    const candidate = stringField(entry.data, "model");
    if (candidate !== undefined && candidate.length > 0) {
      model = candidate;
    }
  }
  return model;
}

function directModelStatePath(ctx: CoreContext): string {
  return join(directModelDir(ctx), "state.json");
}

export async function readLastDirectModel(
  ctx: CoreContext,
): Promise<string | undefined> {
  let text: string;
  try {
    text = await readFile(directModelStatePath(ctx), "utf8");
  } catch {
    return undefined;
  }
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!isObject(parsed)) return undefined;
    const model = stringField(parsed, "lastModel");
    return model !== undefined && model.length > 0 ? model : undefined;
  } catch {
    return undefined;
  }
}

let directModelWriteQueue: Promise<void> = Promise.resolve();

export function writeLastDirectModel(
  ctx: CoreContext,
  model: string,
): Promise<void> {
  const run = directModelWriteQueue.then(async () => {
    await ensureDirectModelDirs(ctx);
    const dir = directModelDir(ctx);
    const target = directModelStatePath(ctx);
    const temp = join(dir, `.state.json.tmp-${randomUUID()}`);
    try {
      await writeFile(
        temp,
        `${JSON.stringify({ lastModel: model }, null, 2)}\n`,
        { encoding: "utf8", flag: "wx" },
      );
      await rename(temp, target);
    } catch (error) {
      await rm(temp, { force: true }).catch(() => undefined);
      throw error;
    }
  });
  directModelWriteQueue = run.catch(() => undefined);
  return run;
}

export async function appendDirectUserMessage(
  sessionPath: string,
  input: { runId: string; content: string; timestamp?: Date },
): Promise<{ id: string; timestamp: string }> {
  const createdAt = input.timestamp ?? new Date();
  return appendDirectEntry(sessionPath, {
    type: "message",
    message: {
      role: "user",
      content: input.content,
      timestamp: createdAt.getTime(),
    },
    limeDirect: { runId: input.runId, role: "user" },
  });
}

export async function appendDirectAssistantMessage(
  sessionPath: string,
  input: { runId: string; content: string; timestamp?: Date },
): Promise<{ id: string; timestamp: string }> {
  const createdAt = input.timestamp ?? new Date();
  return appendDirectEntry(sessionPath, {
    type: "message",
    message: {
      role: "assistant",
      content: [{ type: "text", text: input.content }],
      api: "",
      provider: "",
      model: "",
      usage: zeroUsage(),
      stopReason: "stop",
      timestamp: createdAt.getTime(),
    },
    limeDirect: { runId: input.runId, role: "assistant" },
  });
}

export async function appendDirectError(
  sessionPath: string,
  input: { runId: string; message: string; code?: string },
): Promise<{ id: string; timestamp: string }> {
  return appendDirectEntry(sessionPath, {
    type: "custom",
    customType: "lime.direct.error",
    data: {
      message: input.message,
      ...(input.code === undefined ? {} : { code: input.code }),
    },
    limeDirect: { runId: input.runId },
  });
}

export async function appendDirectTurnEnd(
  sessionPath: string,
  input: DirectTurnStatus,
): Promise<{ id: string; timestamp: string }> {
  return appendDirectEntry(sessionPath, {
    type: "custom",
    customType: "lime.direct.turn",
    data: { runId: input.runId, status: input.status },
    limeDirect: { runId: input.runId },
  });
}

export async function readDirectHistoryFile(
  sessionPath: string,
): Promise<DisplayItem[]> {
  const entries = await readEntries(sessionPath);
  const items: DisplayItem[] = [];

  for (const entry of entries) {
    const entryId = stringField(entry, "id");
    if (entryId === undefined) continue;

    if (entry.type === "message" && isObject(entry.message)) {
      const message = entry.message;
      if (message.role === "user") {
        const text = directMessageText(message.content);
        if (text.length === 0) continue;
        items.push({
          type: "user_message",
          id: `${entryId}:user`,
          text,
          createdAt:
            stringField(entry, "timestamp") ?? new Date(0).toISOString(),
        });
        continue;
      }
      if (message.role === "assistant") {
        const text = directAssistantText(message.content);
        if (text.length === 0) continue;
        const timestamp = stringField(entry, "timestamp");
        items.push({
          type: "assistant_message",
          id: `${entryId}:assistant`,
          text,
          ...(timestamp === undefined ? {} : { createdAt: timestamp }),
        });
      }
      continue;
    }

    if (
      entry.type === "custom" &&
      entry.customType === "lime.direct.error" &&
      isObject(entry.data)
    ) {
      const message = stringField(entry.data, "message");
      if (message === undefined || message.trim().length === 0) continue;
      const code = stringField(entry.data, "code");
      items.push({
        type: "error",
        id: `${entryId}:error`,
        message,
        ...(code === undefined ? {} : { code }),
      });
    }
  }

  return items;
}

export async function readDirectCompletedMessages(
  sessionPath: string,
): Promise<DirectModelContextMessage[]> {
  const entries = await readEntries(sessionPath);
  const groups = new Map<
    string,
    {
      user?: string;
      assistant?: string;
      status?: DirectTurnStatus["status"];
    }
  >();
  const order: string[] = [];

  const groupFor = (runId: string) => {
    let group = groups.get(runId);
    if (group === undefined) {
      group = {};
      groups.set(runId, group);
      order.push(runId);
    }
    return group;
  };

  for (const entry of entries) {
    const direct = isObject(entry.limeDirect) ? entry.limeDirect : undefined;
    const runId =
      direct !== undefined ? stringField(direct, "runId") : undefined;
    if (runId === undefined) continue;

    if (entry.type === "message" && isObject(entry.message)) {
      const group = groupFor(runId);
      if (entry.message.role === "user") {
        const text = directMessageText(entry.message.content);
        if (text.length > 0) group.user = text;
      } else if (entry.message.role === "assistant") {
        const text = directAssistantText(entry.message.content);
        if (text.length > 0) {
          group.assistant =
            group.assistant === undefined
              ? text
              : `${group.assistant}${text}`;
        }
      }
      continue;
    }

    if (
      entry.type === "custom" &&
      entry.customType === "lime.direct.turn" &&
      isObject(entry.data)
    ) {
      const status = stringField(entry.data, "status");
      if (
        status === "completed" ||
        status === "failed" ||
        status === "cancelled"
      ) {
        groupFor(runId).status = status;
      }
    }
  }

  const messages: DirectModelContextMessage[] = [];
  for (const runId of order) {
    const group = groups.get(runId);
    if (
      group === undefined ||
      group.status !== "completed" ||
      group.user === undefined ||
      group.assistant === undefined
    ) {
      continue;
    }
    messages.push({ role: "user", content: group.user });
    messages.push({ role: "assistant", content: group.assistant });
  }
  return messages;
}

async function appendDirectEntry(
  sessionPath: string,
  base: Record<string, unknown>,
): Promise<{ id: string; timestamp: string }> {
  const id = randomUUID();
  const timestamp = new Date().toISOString();
  const parentId = await readLastEntryId(sessionPath);
  const record = { ...base, id, parentId, timestamp };
  try {
    await appendFile(sessionPath, `${JSON.stringify(record)}\n`, "utf8");
  } catch (error) {
    throw new LimeError(
      `写入直连会话失败：${sessionPath}：${errorMessage(error)}`,
      {
        code: "WRITE_DIRECT_SESSION_FAILED",
        hint: "检查直连会话文件是否可写。",
        cause: error,
      },
    );
  }
  return { id, timestamp };
}

async function readLastEntryId(sessionPath: string): Promise<string | null> {
  const entries = await readEntries(sessionPath);
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]!;
    // 会话头仅承载元数据，不属于 id/parentId 树。
    if (entry.type === "session") continue;
    const id = stringField(entry, "id");
    if (id !== undefined) return id;
  }
  return null;
}

async function readEntries(
  sessionPath: string,
): Promise<Record<string, unknown>[]> {
  let text: string;
  try {
    text = await readFile(sessionPath, "utf8");
  } catch (error) {
    throw new LimeError(
      `读取直连会话文件失败：${sessionPath}：${errorMessage(error)}`,
      {
        code: "READ_DIRECT_SESSION_FAILED",
        hint: "检查直连会话文件是否可读。",
        cause: error,
      },
    );
  }
  const entries: Record<string, unknown>[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.trim().length === 0) continue;
    try {
      const value = JSON.parse(line) as unknown;
      if (isObject(value)) entries.push(value);
    } catch {
      // 单个损坏行不影响读取其余会话记录。
    }
  }
  return entries;
}

function directMessageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (typeof block === "string") {
      parts.push(block);
    } else if (
      isObject(block) &&
      block.type === "text" &&
      typeof block.text === "string"
    ) {
      parts.push(block.text);
    }
  }
  return parts.join(" ");
}

function directAssistantText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (
      isObject(block) &&
      block.type === "text" &&
      typeof block.text === "string"
    ) {
      parts.push(block.text);
    }
  }
  return parts.join("");
}

function zeroUsage() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function stringField(
  object: Record<string, unknown>,
  key: string,
): string | undefined {
  const value = object[key];
  return typeof value === "string" ? value : undefined;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
