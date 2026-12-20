import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import { describe, expect, it } from "vitest";
import {
  LimeError,
  createAgent,
  sessionsDir,
  workspaceDir,
  type ChatDriver,
  type CoreContext,
  type DisplayItem,
} from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "chat-test-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-chat-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { root, ownerId: "local" };
}

function headers(): Record<string, string> {
  return { Authorization: `Bearer ${TOKEN}` };
}

function sessionLines(input: {
  id: string;
  timestamp: string;
  cwd: string;
  text: string;
}): string {
  const lines = [
    {
      type: "session",
      version: 3,
      id: input.id,
      timestamp: input.timestamp,
      cwd: input.cwd,
    },
    {
      type: "message",
      id: "u1",
      parentId: null,
      timestamp: input.timestamp,
      message: {
        role: "user",
        content: input.text,
        timestamp: Date.parse(input.timestamp),
      },
    },
  ];
  return lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
}

async function setupAgent(): Promise<{
  ctx: CoreContext;
  workspace: string;
  sessionsRoot: string;
}> {
  const ctx = await tempContext();
  await createAgent(ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "测试",
  });
  const workspace = await realpath(workspaceDir(ctx, "demo"));
  const sessionsRoot = sessionsDir(ctx, "demo");
  await mkdir(sessionsRoot, { recursive: true });
  await writeFile(
    join(sessionsRoot, "older.jsonl"),
    sessionLines({
      id: "older",
      timestamp: "2026-12-14T08:00:00.000Z",
      cwd: workspace,
      text: "较早的消息",
    }),
    "utf8",
  );
  await writeFile(
    join(sessionsRoot, "newer.jsonl"),
    sessionLines({
      id: "newer",
      timestamp: "2026-12-15T09:30:00.000Z",
      cwd: workspace,
      text: "最新的消息",
    }),
    "utf8",
  );
  return { ctx, workspace, sessionsRoot };
}

function item(id: string, text: string): DisplayItem {
  return {
    type: "assistant_message",
    id,
    text,
    createdAt: "2026-12-16T00:00:00.000Z",
  };
}

describe("对话会话列表接口", () => {
  it("要求 Bearer 令牌", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents/demo/chat/sessions");

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: {
        code: "UNAUTHORIZED",
        message: "访问令牌无效或缺失。",
      },
    });
  });

  it("返回当前 Agent 的 workspace 作用域会话且不包含服务器路径", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents/demo/chat/sessions", {
      headers: headers(),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      sessions: Array<Record<string, unknown>>;
    };
    expect(body).toEqual({
      sessions: [
        {
          id: "newer",
          name: "最新的消息",
          nameSource: "default",
          createdAt: "2026-12-15T09:30:00.000Z",
          running: false,
        },
        {
          id: "older",
          name: "较早的消息",
          nameSource: "default",
          createdAt: "2026-12-14T08:00:00.000Z",
          running: false,
        },
      ],
    });
    const text = JSON.stringify(body);
    expect(text).not.toContain(ctx.root);
    expect(text).not.toContain(workspaceDir(ctx, "demo"));
    for (const session of body.sessions) {
      expect(Object.keys(session).sort()).toEqual([
        "createdAt",
        "id",
        "name",
        "nameSource",
        "running",
      ]);
    }
  });

  it("Agent 不存在时返回 404 AGENT_NOT_FOUND", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents/missing/chat/sessions", {
      headers: headers(),
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });
  });
});

describe("对话历史接口", () => {
  it("要求 Bearer 令牌", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request(
      "/api/agents/demo/chat/sessions/newer/messages",
    );

    expect(response.status).toBe(401);
  });

  it("返回历史展示项、游标和 running 标记", async () => {
    const { ctx, sessionsRoot, workspace } = await setupAgent();
    let driverInput: unknown;
    const items = [
      item("i1", "第一"),
      item("i2", "第二"),
      item("i3", "第三"),
    ];
    const driver: ChatDriver = {
      async readHistory(input) {
        driverInput = input;
        return { items };
      },
      async createTurn() {
        throw new Error("unexpected createTurn");
      },
    };
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });

    const response = await app.request(
      "/api/agents/demo/chat/sessions/newer/messages?limit=2",
      { headers: headers() },
    );

    expect(response.status).toBe(200);
    expect(driverInput).toEqual({
      agentId: "demo",
      sessionId: "newer",
      sessionPath: join(sessionsRoot, "newer.jsonl"),
      sessionDir: sessionsRoot,
      cwd: workspace,
    });
    const body = (await response.json()) as {
      items: DisplayItem[];
      nextCursor?: string;
      running: boolean;
    };
    expect(body.items).toEqual([items[1], items[2]]);
    expect(body.nextCursor).toEqual(expect.any(String));
    expect(body.running).toBe(false);
    expect(JSON.stringify(body)).not.toContain(ctx.root);

    const earlier = await app.request(
      `/api/agents/demo/chat/sessions/newer/messages?limit=2&before=${encodeURIComponent(body.nextCursor!)}`,
      { headers: headers() },
    );
    expect(earlier.status).toBe(200);
    const earlierBody = (await earlier.json()) as {
      items: DisplayItem[];
      nextCursor?: string;
    };
    expect(earlierBody.items).toEqual([items[0]]);
    expect(earlierBody.nextCursor).toBeUndefined();
  });

  it("非法会话 id 返回 400，会话不存在返回 404 CHAT_SESSION_NOT_FOUND", async () => {
    const { ctx } = await setupAgent();
    const driver: ChatDriver = {
      async readHistory() {
        return { items: [] };
      },
      async createTurn() {
        throw new Error("unexpected createTurn");
      },
    };
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });

    const invalid = await app.request(
      "/api/agents/demo/chat/sessions/bad%2Fid/messages",
      { headers: headers() },
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: { code: "INVALID_SESSION_ID" },
    });

    const missing = await app.request(
      "/api/agents/demo/chat/sessions/missing/messages",
      { headers: headers() },
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "CHAT_SESSION_NOT_FOUND" },
    });
  });

  it("非法分页参数返回 400", async () => {
    const { ctx } = await setupAgent();
    const driver: ChatDriver = {
      async readHistory() {
        return { items: [] };
      },
      async createTurn() {
        throw new Error("unexpected createTurn");
      },
    };
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });

    for (const query of ["limit=0", "limit=-1", "limit=abc", "limit=1.5", "before=bad"]) {
      const response = await app.request(
        `/api/agents/demo/chat/sessions/newer/messages?${query}`,
        { headers: headers() },
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: {
          code: query.startsWith("before")
            ? "INVALID_HISTORY_CURSOR"
            : "INVALID_HISTORY_LIMIT",
        },
      });
    }
  });

  it("接口错误信息经过数据根目录脱敏", async () => {
    const { ctx } = await setupAgent();
    const driver: ChatDriver = {
      async readHistory() {
        throw new LimeError(`读取失败：${ctx.root}/agents/demo/sessions/newer.jsonl`, {
          code: "READ_CHAT_HISTORY_FAILED",
        });
      },
      async createTurn() {
        throw new Error("unexpected createTurn");
      },
    };
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });

    const response = await app.request(
      "/api/agents/demo/chat/sessions/newer/messages",
      { headers: headers() },
    );

    expect(response.status).toBe(500);
    const body = (await response.json()) as {
      error: { message: string };
    };
    expect(body.error.message).not.toContain(ctx.root);
  });
});
