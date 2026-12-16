import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_HISTORY_LIMIT,
  MAX_HISTORY_LIMIT,
  listChatSessions,
  normalizeHistoryLimit,
  paginateHistory,
  readChatHistory,
  resolveChatSession,
} from "../src/chat/history.js";
import { PiSdkDriver } from "../src/chat/pi-sdk-driver.js";
import type { ChatDriver, DisplayItem } from "../src/chat/types.js";
import { createAgent } from "../src/create.js";
import { sessionsDir, workspaceDir } from "../src/paths.js";
import { sessionScopeDir } from "../src/sessions.js";
import { createTempRoot } from "./helpers.js";

interface SessionOptions {
  id: string;
  timestamp: string;
  cwd?: string;
  name?: string;
  userText?: string;
  assistantText?: string;
  extraEntries?: unknown[];
}

function sessionLines(options: SessionOptions): unknown[] {
  const lines: unknown[] = [
    {
      type: "session",
      version: 3,
      id: options.id,
      timestamp: options.timestamp,
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
    },
  ];
  let parentId: string | null = null;
  if (options.name !== undefined) {
    lines.push({
      type: "session_info",
      id: "info",
      parentId,
      timestamp: options.timestamp,
      name: options.name,
    });
    parentId = "info";
  }
  if (options.userText !== undefined) {
    lines.push({
      type: "message",
      id: "u1",
      parentId,
      timestamp: options.timestamp,
      message: {
        role: "user",
        content: options.userText,
        timestamp: Date.parse(options.timestamp),
      },
    });
    parentId = "u1";
  }
  if (options.assistantText !== undefined) {
    lines.push({
      type: "message",
      id: "a1",
      parentId,
      timestamp: options.timestamp,
      message: {
        role: "assistant",
        content: [{ type: "text", text: options.assistantText }],
        api: "anthropic-messages",
        provider: "anthropic",
        model: "claude-sonnet-5",
        usage: {
          input: 1,
          output: 1,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 2,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
        timestamp: Date.parse(options.timestamp),
      },
    });
  }
  lines.push(...(options.extraEntries ?? []));
  return lines;
}

async function writeSessionFile(
  path: string,
  options: SessionOptions,
): Promise<void> {
  await writeFile(
    path,
    sessionLines(options).map((line) => JSON.stringify(line)).join("\n") + "\n",
    "utf8",
  );
}

async function setupAgent(): Promise<Awaited<ReturnType<typeof createTempRoot>>> {
  const temp = await createTempRoot();
  await createAgent(temp.ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "测试",
  });
  return temp;
}

function display(id: string, type: "user_message" | "assistant_message"): DisplayItem {
  return type === "user_message"
    ? {
        type,
        id,
        text: id,
        createdAt: "2026-12-16T00:00:00.000Z",
      }
    : { type, id, text: id };
}

describe("listChatSessions", () => {
  it("只列出当前 Agent 的 workspace 作用域会话并按创建时间倒序", async () => {
    const temp = await setupAgent();
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
    const root = sessionsDir(temp.ctx, "demo");
    await mkdir(root, { recursive: true });

    await writeSessionFile(join(root, "older.jsonl"), {
      id: "older",
      timestamp: "2026-12-14T10:00:00.000Z",
      cwd: workspace,
      userText: "较早会话",
    });
    await writeSessionFile(join(root, "newer.jsonl"), {
      id: "newer",
      timestamp: "2026-12-15T10:00:00.000Z",
      cwd: workspace,
      name: "命名会话",
      userText: "最新会话",
    });

    const otherWorkspace = join(temp.root, "other-project");
    await mkdir(otherWorkspace, { recursive: true });
    const otherScope = sessionScopeDir(temp.ctx, "demo", otherWorkspace);
    await mkdir(otherScope, { recursive: true });
    await writeSessionFile(join(otherScope, "other.jsonl"), {
      id: "other-scope",
      timestamp: "2026-12-16T10:00:00.000Z",
      cwd: await realpath(otherWorkspace),
      userText: "其他作用域",
    });

    await createAgent(temp.ctx, {
      id: "second",
      model: "anthropic/claude-sonnet-5",
      prompt: "测试",
    });
    const secondRoot = sessionsDir(temp.ctx, "second");
    await mkdir(secondRoot, { recursive: true });
    await writeSessionFile(join(secondRoot, "other-agent.jsonl"), {
      id: "other-agent",
      timestamp: "2026-12-16T11:00:00.000Z",
      cwd: await realpath(workspaceDir(temp.ctx, "second")),
      userText: "其他 Agent",
    });

    const sessions = await listChatSessions(temp.ctx, "demo");

    expect(sessions).toEqual([
      {
        id: "newer",
        name: "命名会话",
        createdAt: "2026-12-15T10:00:00.000Z",
      },
      {
        id: "older",
        name: "较早会话",
        createdAt: "2026-12-14T10:00:00.000Z",
      },
    ]);
    for (const session of sessions) {
      expect(Object.keys(session).sort()).toEqual(["createdAt", "id", "name"]);
    }
  });

  it("Agent 不存在时返回 AGENT_NOT_FOUND", async () => {
    const temp = await createTempRoot();
    await expect(listChatSessions(temp.ctx, "missing")).rejects.toMatchObject({
      code: "AGENT_NOT_FOUND",
    });
  });
});

describe("resolveChatSession", () => {
  it("拒绝非法会话 id", async () => {
    const temp = await setupAgent();
    await expect(
      resolveChatSession(temp.ctx, "demo", "../escape"),
    ).rejects.toMatchObject({ code: "INVALID_SESSION_ID" });
  });

  it("不存在的会话、其他作用域会话和其他 Agent 会话都返回 CHAT_SESSION_NOT_FOUND", async () => {
    const temp = await setupAgent();
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
    const root = sessionsDir(temp.ctx, "demo");
    await mkdir(root, { recursive: true });
    await writeSessionFile(join(root, "exists.jsonl"), {
      id: "exists",
      timestamp: "2026-12-15T10:00:00.000Z",
      cwd: workspace,
      userText: "存在",
    });

    const otherWorkspace = join(temp.root, "other-project");
    await mkdir(otherWorkspace, { recursive: true });
    const otherScope = sessionScopeDir(temp.ctx, "demo", otherWorkspace);
    await mkdir(otherScope, { recursive: true });
    await writeSessionFile(join(otherScope, "scoped.jsonl"), {
      id: "scoped",
      timestamp: "2026-12-15T10:00:00.000Z",
      cwd: await realpath(otherWorkspace),
      userText: "其他作用域",
    });

    await createAgent(temp.ctx, {
      id: "second",
      model: "anthropic/claude-sonnet-5",
      prompt: "测试",
    });
    const secondRoot = sessionsDir(temp.ctx, "second");
    await mkdir(secondRoot, { recursive: true });
    await writeSessionFile(join(secondRoot, "second-session.jsonl"), {
      id: "second-session",
      timestamp: "2026-12-15T10:00:00.000Z",
      cwd: await realpath(workspaceDir(temp.ctx, "second")),
      userText: "其他 Agent",
    });

    for (const id of ["missing", "scoped", "second-session"]) {
      await expect(
        resolveChatSession(temp.ctx, "demo", id),
      ).rejects.toMatchObject({ code: "CHAT_SESSION_NOT_FOUND" });
    }

    const resolved = await resolveChatSession(temp.ctx, "demo", "exists");
    expect(resolved.workspace).toBe(workspace);
    expect(resolved.sessionPath).toBe(join(root, "exists.jsonl"));
  });
});

describe("历史分页", () => {
  const items = Array.from({ length: 120 }, (_, index) =>
    display(`item-${String(index).padStart(3, "0")}`, index % 2 === 0 ? "user_message" : "assistant_message"),
  );

  it("默认 50 条，最多 100 条", () => {
    expect(DEFAULT_HISTORY_LIMIT).toBe(50);
    expect(MAX_HISTORY_LIMIT).toBe(100);
    expect(normalizeHistoryLimit(undefined)).toBe(50);
    expect(normalizeHistoryLimit(10)).toBe(10);
    expect(normalizeHistoryLimit(500)).toBe(100);
    for (const invalid of [0, -1, 1.5, Number.NaN]) {
      expect(() => normalizeHistoryLimit(invalid)).toThrow(
        /历史条数限制非法/,
      );
    }
  });

  it("按从旧到新取最近一页并使用不透明游标向前翻页", () => {
    const latest = paginateHistory(items);
    expect(latest.items).toHaveLength(50);
    expect(latest.items[0]?.id).toBe("item-070");
    expect(latest.items.at(-1)?.id).toBe("item-119");
    expect(latest.nextCursor).toBeDefined();
    expect(Buffer.from(latest.nextCursor!, "base64url").toString("utf8")).not.toContain("/");

    const previous = paginateHistory(items, {
      before: latest.nextCursor,
      limit: 50,
    });
    expect(previous.items[0]?.id).toBe("item-020");
    expect(previous.items.at(-1)?.id).toBe("item-069");
    expect(previous.nextCursor).toBeDefined();

    const first = paginateHistory(items, {
      before: previous.nextCursor,
      limit: 50,
    });
    expect(first.items.map((item) => item.id)).toEqual(
      items.slice(0, 20).map((item) => item.id),
    );
    expect(first.nextCursor).toBeUndefined();
  });

  it("没有更早内容时省略游标", () => {
    const page = paginateHistory(items.slice(0, 5), { limit: 50 });
    expect(page.items).toHaveLength(5);
    expect(page.nextCursor).toBeUndefined();
  });

  it("非法游标返回明确错误", () => {
    expect(() => paginateHistory(items, { before: "not-a-cursor" })).toThrow(
      expect.objectContaining({ code: "INVALID_HISTORY_CURSOR" }),
    );
    const missingId = Buffer.from(
      JSON.stringify({ v: 1, before: "not-found" }),
      "utf8",
    ).toString("base64url");
    expect(() => paginateHistory(items, { before: missingId })).toThrow(
      expect.objectContaining({ code: "INVALID_HISTORY_CURSOR" }),
    );
  });
});

describe("readChatHistory", () => {
  it("解析会话位置、调用驱动并分页，返回 running 标记", async () => {
    const temp = await setupAgent();
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
    const root = sessionsDir(temp.ctx, "demo");
    await mkdir(root, { recursive: true });
    await writeSessionFile(join(root, "agent-demo.jsonl"), {
      id: "agent-demo",
      timestamp: "2026-12-16T00:00:00.000Z",
      cwd: workspace,
      userText: "你好",
    });

    let received: unknown;
    const driver: ChatDriver = {
      async readHistory(input) {
        received = input;
        return {
          items: ["a", "b", "c"].map((id) => display(id, "assistant_message")),
        };
      },
      async createTurn() {
        throw new Error("unexpected createTurn");
      },
    };

    const result = await readChatHistory({
      ctx: temp.ctx,
      agentId: "demo",
      sessionId: "agent-demo",
      driver,
      limit: 2,
    });

    expect(received).toEqual({
      agentId: "demo",
      sessionId: "agent-demo",
      sessionPath: join(root, "agent-demo.jsonl"),
      sessionDir: root,
      cwd: workspace,
    });
    expect(result).toEqual({
      items: [display("b", "assistant_message"), display("c", "assistant_message")],
      nextCursor: expect.any(String),
      running: false,
    });
  });
});

describe("PiSdkDriver 历史读取", () => {
  it("从真实会话文件格式读取活动分支的用户和助手文本，跳过状态条目与图片数据", async () => {
    const temp = await setupAgent();
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
    const root = sessionsDir(temp.ctx, "demo");
    await mkdir(root, { recursive: true });
    const path = join(root, "sample.jsonl");
    const timestamp = "2026-12-16T02:03:04.000Z";
    const lines = [
      {
        type: "session",
        version: 3,
        id: "sample",
        timestamp,
        cwd: workspace,
      },
      {
        type: "message",
        id: "u1",
        parentId: null,
        timestamp,
        message: {
          role: "user",
          content: [
            { type: "text", text: "看看这张图" },
            { type: "image", data: "AAAA", mimeType: "image/png" },
          ],
          timestamp: Date.parse(timestamp),
        },
      },
      {
        type: "model_change",
        id: "m1",
        parentId: "u1",
        timestamp,
        provider: "anthropic",
        modelId: "claude-sonnet-5",
      },
      {
        type: "message",
        id: "a1",
        parentId: "m1",
        timestamp,
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "内部思考" },
            { type: "text", text: "这是 **回答**" },
          ],
          api: "anthropic-messages",
          provider: "anthropic",
          model: "claude-sonnet-5",
          usage: {
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 2,
            cost: {
              input: 0,
              output: 0,
              cacheRead: 0,
              cacheWrite: 0,
              total: 0,
            },
          },
          stopReason: "stop",
          timestamp: Date.parse(timestamp),
        },
      },
    ];
    await writeFile(
      path,
      lines.map((line) => JSON.stringify(line)).join("\n") + "\n",
      "utf8",
    );

    const driver = new PiSdkDriver();
    const page = await driver.readHistory({
      agentId: "demo",
      sessionId: "sample",
      sessionPath: path,
      sessionDir: root,
      cwd: workspace,
    });

    expect(page.items).toEqual([
      {
        type: "user_message",
        id: "u1:user",
        text: "看看这张图\n[图片]",
        createdAt: timestamp,
      },
      {
        type: "assistant_message",
        id: "a1:assistant",
        text: "这是 **回答**",
        createdAt: timestamp,
      },
    ]);
  });
});
