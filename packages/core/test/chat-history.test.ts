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
        running: false,
      },
      {
        id: "older",
        name: "较早会话",
        createdAt: "2026-12-14T10:00:00.000Z",
        running: false,
      },
    ]);
    for (const session of sessions) {
      expect(Object.keys(session).sort()).toEqual([
        "createdAt",
        "id",
        "name",
        "running",
      ]);
    }
  });

  it("根据活动运行回调标记会话 running", async () => {
    const temp = await setupAgent();
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
    const root = sessionsDir(temp.ctx, "demo");
    await mkdir(root, { recursive: true });
    await writeSessionFile(join(root, "active.jsonl"), {
      id: "active",
      timestamp: "2026-12-15T10:00:00.000Z",
      cwd: workspace,
      userText: "运行中",
    });
    await writeSessionFile(join(root, "idle.jsonl"), {
      id: "idle",
      timestamp: "2026-12-14T10:00:00.000Z",
      cwd: workspace,
      userText: "空闲",
    });

    const sessions = await listChatSessions(temp.ctx, "demo", {
      isRunning: (agentId, sessionId) =>
        agentId === "demo" && sessionId === "active",
    });

    expect(sessions.map((session) => [session.id, session.running])).toEqual([
      ["active", true],
      ["idle", false],
    ]);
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
    expect(normalizeHistoryLimit(100)).toBe(100);
    expect(normalizeHistoryLimit(101)).toBe(100);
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

  it("传入活动运行回调时返回 running 标记，未落盘的新会话返回空历史", async () => {
    const temp = await setupAgent();
    const root = sessionsDir(temp.ctx, "demo");
    await mkdir(root, { recursive: true });
    const driver: ChatDriver = {
      async readHistory() {
        return { items: [] };
      },
      async createTurn() {
        throw new Error("unexpected createTurn");
      },
    };

    const fresh = await readChatHistory({
      ctx: temp.ctx,
      agentId: "demo",
      sessionId: "agent-demo-fresh",
      driver,
      isRunning: (agentId, sessionId) =>
        agentId === "demo" && sessionId === "agent-demo-fresh",
    });
    expect(fresh).toEqual({ items: [], running: true });

    await expect(
      readChatHistory({
        ctx: temp.ctx,
        agentId: "demo",
        sessionId: "agent-demo-fresh",
        driver,
      }),
    ).rejects.toMatchObject({ code: "CHAT_SESSION_NOT_FOUND" });

    await expect(
      readChatHistory({
        ctx: temp.ctx,
        agentId: "demo",
        sessionId: "bad/id",
        driver,
        isRunning: () => true,
      }),
    ).rejects.toMatchObject({ code: "INVALID_SESSION_ID" });
  });
});

describe("PiSdkDriver 历史读取", () => {
  it("从真实会话文件格式读取活动分支的用户、助手文本和思考，跳过状态条目与图片数据", async () => {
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
        type: "thinking",
        id: "a1:thinking",
        text: "内部思考",
      },
      {
        type: "assistant_message",
        id: "a1:assistant",
        text: "这是 **回答**",
        createdAt: timestamp,
      },
    ]);
  });

  it("合并工具结果到对应工具调用，按是否出错标记完成或失败，图片只保留占位", async () => {
    const temp = await setupAgent();
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
    const root = sessionsDir(temp.ctx, "demo");
    await mkdir(root, { recursive: true });
    const path = join(root, "tools.jsonl");
    const startedAt = "2026-12-16T02:03:04.000Z";
    const firstResultAt = "2026-12-16T02:03:05.000Z";
    const secondResultAt = "2026-12-16T02:03:06.000Z";
    const lines: unknown[] = [
      {
        type: "session",
        version: 3,
        id: "tools",
        timestamp: startedAt,
        cwd: workspace,
      },
      {
        type: "message",
        id: "u1",
        parentId: null,
        timestamp: startedAt,
        message: {
          role: "user",
          content: "读取文件并执行命令",
          timestamp: Date.parse(startedAt),
        },
      },
      {
        type: "message",
        id: "a1",
        parentId: "u1",
        timestamp: startedAt,
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "先读取文件" },
            { type: "text", text: "我来看看" },
            {
              type: "toolCall",
              id: "call_1",
              name: "read",
              arguments: { path: "src/a.ts", options: { deep: true } },
            },
            {
              type: "toolCall",
              id: "call_2",
              name: "bash",
              arguments: { command: "false" },
            },
          ],
          stopReason: "toolUse",
          timestamp: Date.parse(startedAt),
        },
      },
      {
        type: "message",
        id: "r1",
        parentId: "a1",
        timestamp: firstResultAt,
        message: {
          role: "toolResult",
          toolCallId: "call_1",
          toolName: "read",
          content: [
            { type: "text", text: "文件内容" },
            { type: "image", data: "AAAA", mimeType: "image/png" },
          ],
          isError: false,
          timestamp: Date.parse(firstResultAt),
        },
      },
      {
        type: "message",
        id: "r2",
        parentId: "r1",
        timestamp: secondResultAt,
        message: {
          role: "toolResult",
          toolCallId: "call_2",
          toolName: "bash",
          content: [{ type: "text", text: "命令失败" }],
          isError: true,
          timestamp: Date.parse(secondResultAt),
        },
      },
      {
        type: "message",
        id: "a2",
        parentId: "r2",
        timestamp: secondResultAt,
        message: {
          role: "assistant",
          content: [{ type: "text", text: "处理完成" }],
          stopReason: "stop",
          timestamp: Date.parse(secondResultAt),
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
      sessionId: "tools",
      sessionPath: path,
      sessionDir: root,
      cwd: workspace,
    });

    expect(page.items).toEqual([
      {
        type: "user_message",
        id: "u1:user",
        text: "读取文件并执行命令",
        createdAt: startedAt,
      },
      {
        type: "thinking",
        id: "a1:thinking",
        text: "先读取文件",
      },
      {
        type: "assistant_message",
        id: "a1:assistant",
        text: "我来看看",
        createdAt: startedAt,
      },
      {
        type: "tool_call",
        id: "a1:tool:call_1",
        name: "read",
        status: "completed",
        input: JSON.stringify(
          { path: "src/a.ts", options: { deep: true } },
          null,
          2,
        ),
        output: "文件内容\n[图片]",
        startedAt,
        endedAt: firstResultAt,
      },
      {
        type: "tool_call",
        id: "a1:tool:call_2",
        name: "bash",
        status: "failed",
        input: JSON.stringify({ command: "false" }, null, 2),
        output: "命令失败",
        startedAt,
        endedAt: secondResultAt,
      },
      {
        type: "assistant_message",
        id: "a2:assistant",
        text: "处理完成",
        createdAt: secondResultAt,
      },
    ]);
  });

  it("只读取当前活动分支，跳过状态类条目和不可展示的扩展条目", async () => {
    const temp = await setupAgent();
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
    const root = sessionsDir(temp.ctx, "demo");
    await mkdir(root, { recursive: true });
    const path = join(root, "branch.jsonl");
    const timestamp = "2026-12-16T02:03:04.000Z";
    const lines = [
      {
        type: "session",
        version: 3,
        id: "branch",
        timestamp,
        cwd: workspace,
      },
      {
        type: "model_change",
        id: "m0",
        parentId: null,
        timestamp,
        provider: "anthropic",
        modelId: "claude-sonnet-5",
      },
      {
        type: "message",
        id: "u1",
        parentId: "m0",
        timestamp,
        message: { role: "user", content: "共同起点", timestamp: Date.parse(timestamp) },
      },
      {
        type: "message",
        id: "a1",
        parentId: "u1",
        timestamp,
        message: {
          role: "assistant",
          content: [{ type: "text", text: "旧分支回答" }],
          stopReason: "stop",
          timestamp: Date.parse(timestamp),
        },
      },
      {
        type: "message",
        id: "u2",
        parentId: "u1",
        timestamp,
        message: { role: "user", content: "新分支问题", timestamp: Date.parse(timestamp) },
      },
      {
        type: "thinking_level_change",
        id: "s1",
        parentId: "u2",
        timestamp,
        thinkingLevel: "high",
      },
      {
        type: "model_change",
        id: "s2",
        parentId: "s1",
        timestamp,
        provider: "anthropic",
        modelId: "claude-sonnet-5",
      },
      {
        type: "message",
        id: "a2",
        parentId: "s2",
        timestamp,
        message: {
          role: "assistant",
          content: [
            { type: "thinking", thinking: "" },
            { type: "text", text: "新分支回答" },
          ],
          stopReason: "stop",
          timestamp: Date.parse(timestamp),
        },
      },
      {
        type: "usage",
        id: "s3",
        parentId: "a2",
        timestamp,
        usage: { input: 1, output: 1 },
      },
      {
        type: "custom",
        id: "s4",
        parentId: "s3",
        timestamp,
        customType: "demo-state",
        data: { hidden: true },
      },
      {
        type: "custom_message",
        id: "s5",
        parentId: "s4",
        timestamp,
        customType: "demo-extension",
        content: "扩展私有消息",
        display: true,
      },
      {
        type: "compaction",
        id: "s6",
        parentId: "s5",
        timestamp,
        summary: "压缩摘要",
      },
      {
        type: "label",
        id: "s7",
        parentId: "s6",
        timestamp,
        targetId: "a2",
        label: "标签",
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
      sessionId: "branch",
      sessionPath: path,
      sessionDir: root,
      cwd: workspace,
    });

    expect(page.items).toEqual([
      {
        type: "user_message",
        id: "u1:user",
        text: "共同起点",
        createdAt: timestamp,
      },
      {
        type: "user_message",
        id: "u2:user",
        text: "新分支问题",
        createdAt: timestamp,
      },
      {
        type: "assistant_message",
        id: "a2:assistant",
        text: "新分支回答",
        createdAt: timestamp,
      },
    ]);
  });
});
