import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it, vi } from "vitest";
import {
  ChatService,
  createAgent,
  removeAgent,
  sessionsDir,
  workspaceDir,
  type ChatDriver,
  type CoreContext,
} from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "cross-agent-sessions-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-cross-sessions-"));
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
  name?: string;
}): string {
  const lines: unknown[] = [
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
  if (input.name !== undefined) {
    lines.push({
      type: "session_info",
      id: "info",
      parentId: "u1",
      timestamp: input.timestamp,
      name: input.name,
    });
  }
  return lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
}

async function createTestAgent(
  ctx: CoreContext,
  id: string,
  name: string,
): Promise<{ workspace: string; sessionsRoot: string }> {
  await createAgent(ctx, {
    id,
    name,
    model: "anthropic/claude-sonnet-5",
    prompt: "测试",
  });
  const workspace = await realpath(workspaceDir(ctx, id));
  const sessionsRoot = sessionsDir(ctx, id);
  await mkdir(sessionsRoot, { recursive: true });
  return { workspace, sessionsRoot };
}

async function writeSession(
  sessionsRoot: string,
  input: {
    id: string;
    timestamp: string;
    cwd: string;
    text: string;
    name?: string;
  },
): Promise<void> {
  await writeFile(
    join(sessionsRoot, `${input.id}.jsonl`),
    sessionLines(input),
    "utf8",
  );
}

function fakeDriver(): ChatDriver {
  return {
    async readHistory() {
      return { items: [] };
    },
    async createTurn() {
      throw new Error("unexpected createTurn");
    },
  };
}

describe("跨 Agent 会话列表接口", () => {
  it("要求 Bearer 令牌", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/chat/sessions");

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: {
        code: "UNAUTHORIZED",
        message: "访问令牌无效或缺失。",
      },
    });
  });

  it("聚合所有未归档 Agent 的 workspace 作用域会话，按创建时间倒序且同时间次序确定", async () => {
    const ctx = await tempContext();
    const alpha = await createTestAgent(ctx, "alpha", "Alpha 助手");
    const beta = await createTestAgent(ctx, "beta", "Beta 助手");
    const gamma = await createTestAgent(ctx, "gamma", "Gamma 助手");

    await writeSession(alpha.sessionsRoot, {
      id: "a1",
      timestamp: "2026-12-15T09:00:00.000Z",
      cwd: alpha.workspace,
      text: "Alpha 第二条",
      name: "Alpha 自定义",
    });
    await writeSession(alpha.sessionsRoot, {
      id: "a0",
      timestamp: "2026-12-15T09:00:00.000Z",
      cwd: alpha.workspace,
      text: "Alpha 第一条",
    });
    await writeSession(alpha.sessionsRoot, {
      id: "a-old",
      timestamp: "2026-12-14T08:00:00.000Z",
      cwd: alpha.workspace,
      text: "Alpha 较早",
    });
    await writeSession(beta.sessionsRoot, {
      id: "b1",
      timestamp: "2026-12-15T09:00:00.000Z",
      cwd: beta.workspace,
      text: "Beta 同时",
    });
    await writeSession(beta.sessionsRoot, {
      id: "b-new",
      timestamp: "2026-12-16T10:00:00.000Z",
      cwd: beta.workspace,
      text: "Beta 最新",
    });
    // 非 workspace 作用域会话不应出现在结果中。
    const scopedDir = join(alpha.sessionsRoot, "scopes", "deadbeef");
    await mkdir(scopedDir, { recursive: true });
    await writeSession(scopedDir, {
      id: "a-scoped",
      timestamp: "2026-12-17T00:00:00.000Z",
      cwd: "/tmp/other-working-directory",
      text: "其他目录会话",
    });
    await writeSession(gamma.sessionsRoot, {
      id: "g1",
      timestamp: "2026-12-17T01:00:00.000Z",
      cwd: gamma.workspace,
      text: "已归档会话",
    });
    await removeAgent(ctx, "gamma");

    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/chat/sessions", {
      headers: headers(),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      sessions: Array<Record<string, unknown>>;
    };
    expect(body).toEqual({
      sessions: [
        {
          id: "b-new",
          name: "Beta 最新",
          nameSource: "default",
          createdAt: "2026-12-16T10:00:00.000Z",
          running: false,
          agent: { id: "beta", name: "Beta 助手" },
        },
        {
          id: "a0",
          name: "Alpha 第一条",
          nameSource: "default",
          createdAt: "2026-12-15T09:00:00.000Z",
          running: false,
          agent: { id: "alpha", name: "Alpha 助手" },
        },
        {
          id: "a1",
          name: "Alpha 自定义",
          nameSource: "custom",
          createdAt: "2026-12-15T09:00:00.000Z",
          running: false,
          agent: { id: "alpha", name: "Alpha 助手" },
        },
        {
          id: "b1",
          name: "Beta 同时",
          nameSource: "default",
          createdAt: "2026-12-15T09:00:00.000Z",
          running: false,
          agent: { id: "beta", name: "Beta 助手" },
        },
        {
          id: "a-old",
          name: "Alpha 较早",
          nameSource: "default",
          createdAt: "2026-12-14T08:00:00.000Z",
          running: false,
          agent: { id: "alpha", name: "Alpha 助手" },
        },
      ],
    });
    for (const session of body.sessions) {
      expect(Object.keys(session).sort()).toEqual([
        "agent",
        "createdAt",
        "id",
        "name",
        "nameSource",
        "running",
      ]);
      expect(Object.keys(session.agent as object).sort()).toEqual([
        "id",
        "name",
      ]);
    }
    const text = JSON.stringify(body);
    expect(text).not.toContain(ctx.root);
    expect(text).not.toContain(alpha.sessionsRoot);
    expect(text).not.toContain(beta.sessionsRoot);
    expect(text).not.toContain(alpha.workspace);
    expect(text).not.toContain(beta.workspace);
    expect(text).not.toContain("a-scoped");
    expect(text).not.toContain("g1");
  });

  it("运行中的会话携带 running 标记", async () => {
    const ctx = await tempContext();
    const alpha = await createTestAgent(ctx, "alpha", "Alpha 助手");
    const beta = await createTestAgent(ctx, "beta", "Beta 助手");
    await writeSession(alpha.sessionsRoot, {
      id: "s1",
      timestamp: "2026-12-15T09:00:00.000Z",
      cwd: alpha.workspace,
      text: "运行中的会话",
    });
    await writeSession(alpha.sessionsRoot, {
      id: "s2",
      timestamp: "2026-12-14T08:00:00.000Z",
      cwd: alpha.workspace,
      text: "空闲的会话",
    });
    await writeSession(beta.sessionsRoot, {
      id: "s1",
      timestamp: "2026-12-13T08:00:00.000Z",
      cwd: beta.workspace,
      text: "同名不同 Agent",
    });

    const service = new ChatService({ ctx, driver: fakeDriver() });
    vi.spyOn(service, "isRunning").mockImplementation(
      (agentId, sessionId) => agentId === "alpha" && sessionId === "s1",
    );
    const app = createApiApp({ ctx, token: TOKEN, chatService: service });

    const response = await app.request("/api/chat/sessions", {
      headers: headers(),
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      sessions: Array<{ id: string; agent: { id: string }; running: boolean }>;
    };
    expect(
      body.sessions.map((session) => [
        session.agent.id,
        session.id,
        session.running,
      ]),
    ).toEqual([
      ["alpha", "s1", true],
      ["alpha", "s2", false],
      ["beta", "s1", false],
    ]);
  });

  it("没有任何会话时返回空数组", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/chat/sessions", {
      headers: headers(),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ sessions: [] });
  });
});
