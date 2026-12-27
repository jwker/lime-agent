import {
  mkdir,
  mkdtemp,
  readdir,
  realpath,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import {
  ChatService,
  createAgent,
  directModelSessionsDir,
  sessionsDir,
  workspaceDir,
  type ChatDriver,
  type ChatEvent,
  type ChatTurnHandle,
  type CoreContext,
  type CreateTurnInput,
  type HistoryPage,
  type ReadHistoryInput,
} from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "chat-trash-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-trash-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { root, ownerId: "local" };
}

function headers(): Record<string, string> {
  return {
    Authorization: `Bearer ${TOKEN}`,
    "Content-Type": "application/json",
  };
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
      name: "已有自定义名称",
    }),
    "utf8",
  );
  return { ctx, workspace, sessionsRoot };
}

describe("删除会话与回收站接口", () => {
  it("要求 Bearer 令牌", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    for (const [method, path] of [
      ["DELETE", "/api/agents/demo/chat/sessions/newer"],
      ["GET", "/api/chat/trash"],
      ["POST", "/api/chat/trash/demo/newer/restore"],
      ["DELETE", "/api/chat/trash/demo/newer"],
      ["DELETE", "/api/chat/trash"],
    ] as const) {
      const response = await app.request(path, { method });
      expect(response.status).toBe(401);
    }
  });

  it("删除会话移入回收站，列表不再包含且回收站可列出", async () => {
    const { ctx, sessionsRoot } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents/demo/chat/sessions/newer", {
      method: "DELETE",
      headers: headers(),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });

    const list = await app.request("/api/agents/demo/chat/sessions", {
      headers: headers(),
    });
    expect(
      ((await list.json()) as { sessions: Array<{ id: string }> }).sessions.map(
        (session) => session.id,
      ),
    ).toEqual(["older"]);

    const trash = await app.request("/api/chat/trash", { headers: headers() });
    expect(trash.status).toBe(200);
    const body = (await trash.json()) as {
      items: Array<{
        agent: { id: string; name: string };
        sessionId: string;
        name: string;
        deletedAt: string;
      }>;
    };
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({
      agent: { id: "demo", name: "demo" },
      sessionId: "newer",
      name: "已有自定义名称",
    });
    expect(Number.isNaN(Date.parse(body.items[0]!.deletedAt))).toBe(false);
    expect(JSON.stringify(body)).not.toContain(ctx.root);

    const trashEntries = await readdir(join(sessionsRoot, ".trash"));
    expect(trashEntries).toHaveLength(1);
  });

  it("删除不存在的会话、未归档 Agent 或非法 id 返回对应错误", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const missing = await app.request(
      "/api/agents/demo/chat/sessions/missing",
      { method: "DELETE", headers: headers() },
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "CHAT_SESSION_NOT_FOUND" },
    });

    const missingAgent = await app.request(
      "/api/agents/nope/chat/sessions/newer",
      { method: "DELETE", headers: headers() },
    );
    expect(missingAgent.status).toBe(404);
    expect(await missingAgent.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });

    const badId = await app.request(
      "/api/agents/demo/chat/sessions/bad%2Fid",
      { method: "DELETE", headers: headers() },
    );
    expect(badId.status).toBe(400);
    expect(await badId.json()).toMatchObject({
      error: { code: "INVALID_SESSION_ID" },
    });
  });

  it("运行中的会话删除返回 409 CHAT_SESSION_RUNNING", async () => {
    const { ctx } = await setupAgent();
    let finishTurn: (() => void) | undefined;
    const driver: ChatDriver = {
      async readHistory(_input: ReadHistoryInput): Promise<HistoryPage> {
        return { items: [] };
      },
      async createTurn(
        _input: CreateTurnInput,
        listener: (event: ChatEvent) => void,
      ): Promise<ChatTurnHandle> {
        let resolveDone = (): void => {};
        const done = new Promise<void>((resolve) => {
          resolveDone = resolve;
        });
        finishTurn = () => {
          listener({
            type: "turn_end",
            runId: "run-1",
            status: "completed",
          });
          resolveDone();
        };
        return { abort: async () => {}, done };
      },
    };
    const service = new ChatService({ ctx, driver });
    const app = createApiApp({
      ctx,
      token: TOKEN,
      chatDriver: driver,
      chatService: service,
    });
    const turn = await service.startTurn({
      agentId: "demo",
      sessionId: "newer",
      message: "正在运行",
    });

    const response = await app.request("/api/agents/demo/chat/sessions/newer", {
      method: "DELETE",
      headers: headers(),
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: "CHAT_SESSION_RUNNING" },
    });

    finishTurn?.();
    await turn.done;
  });

  it("恢复会话后会话回到列表，回收站清空", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });
    await app.request("/api/agents/demo/chat/sessions/newer", {
      method: "DELETE",
      headers: headers(),
    });

    const response = await app.request(
      "/api/chat/trash/demo/newer/restore",
      { method: "POST", headers: headers() },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });

    const list = await app.request("/api/agents/demo/chat/sessions", {
      headers: headers(),
    });
    const body = (await list.json()) as {
      sessions: Array<{ id: string; name: string }>;
    };
    expect(body.sessions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: "newer", name: "已有自定义名称" }),
      ]),
    );

    const trash = await app.request("/api/chat/trash", { headers: headers() });
    expect(await trash.json()).toEqual({ items: [] });
  });

  it("恢复冲突返回 409 CHAT_SESSION_CONFLICT", async () => {
    const { ctx, workspace, sessionsRoot } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });
    await app.request("/api/agents/demo/chat/sessions/newer", {
      method: "DELETE",
      headers: headers(),
    });
    await writeFile(
      join(sessionsRoot, "recreated.jsonl"),
      sessionLines({
        id: "newer",
        timestamp: "2026-12-16T01:00:00.000Z",
        cwd: workspace,
        text: "同 id 新会话",
      }),
      "utf8",
    );

    const response = await app.request(
      "/api/chat/trash/demo/newer/restore",
      { method: "POST", headers: headers() },
    );

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: "CHAT_SESSION_CONFLICT" },
    });
  });

  it("永久删除单条回收项与清空回收站", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });
    await app.request("/api/agents/demo/chat/sessions/newer", {
      method: "DELETE",
      headers: headers(),
    });
    await app.request("/api/agents/demo/chat/sessions/older", {
      method: "DELETE",
      headers: headers(),
    });

    const permanent = await app.request("/api/chat/trash/demo/newer", {
      method: "DELETE",
      headers: headers(),
    });
    expect(permanent.status).toBe(200);
    expect(await permanent.json()).toEqual({ ok: true });

    const afterPermanent = await app.request("/api/chat/trash", {
      headers: headers(),
    });
    expect(
      ((await afterPermanent.json()) as { items: Array<{ sessionId: string }> })
        .items,
    ).toEqual([expect.objectContaining({ sessionId: "older" })]);

    const cleared = await app.request("/api/chat/trash", {
      method: "DELETE",
      headers: headers(),
    });
    expect(cleared.status).toBe(200);
    expect(await cleared.json()).toEqual({ ok: true });

    const empty = await app.request("/api/chat/trash", { headers: headers() });
    expect(await empty.json()).toEqual({ items: [] });

    const again = await app.request("/api/chat/trash", {
      method: "DELETE",
      headers: headers(),
    });
    expect(again.status).toBe(200);

    const missing = await app.request("/api/chat/trash/demo/newer", {
      method: "DELETE",
      headers: headers(),
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "CHAT_SESSION_NOT_FOUND" },
    });
  });

  it("已归档 Agent 的已删除会话不出现在回收站", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });
    await app.request("/api/agents/demo/chat/sessions/newer", {
      method: "DELETE",
      headers: headers(),
    });
    const archive = await app.request("/api/agents/demo", {
      method: "DELETE",
      headers: headers(),
    });
    expect(archive.status).toBe(200);

    const trash = await app.request("/api/chat/trash", { headers: headers() });
    expect(await trash.json()).toEqual({ items: [] });
  });

  it("直连模型会话可删除、列出并恢复", async () => {
    const { ctx } = await setupAgent();
    const directDir = directModelSessionsDir(ctx);
    await mkdir(directDir, { recursive: true });
    await writeFile(
      join(directDir, "direct-session.jsonl"),
      sessionLines({
        id: "direct-session",
        timestamp: "2026-12-16T03:00:00.000Z",
        cwd: "",
        text: "直连模型会话",
      }),
      "utf8",
    );
    const app = createApiApp({ ctx, token: TOKEN });

    const deleted = await app.request(
      "/api/agents/direct-model/chat/sessions/direct-session",
      { method: "DELETE", headers: headers() },
    );
    expect(deleted.status).toBe(200);

    const trash = await app.request("/api/chat/trash", { headers: headers() });
    expect(await trash.json()).toMatchObject({
      items: [
        {
          agent: { id: "direct-model", name: "直连模型" },
          sessionId: "direct-session",
          name: "直连模型会话",
        },
      ],
    });

    const restored = await app.request(
      "/api/chat/trash/direct-model/direct-session/restore",
      { method: "POST", headers: headers() },
    );
    expect(restored.status).toBe(200);
    const sessions = await app.request(
      "/api/agents/direct-model/chat/sessions",
      { headers: headers() },
    );
    expect(
      ((await sessions.json()) as { sessions: Array<{ id: string }> }).sessions,
    ).toEqual([expect.objectContaining({ id: "direct-session" })]);
  });
});
