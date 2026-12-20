import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import {
  ChatService,
  createAgent,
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

const TOKEN = "session-rename-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-rename-"));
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

function patch(
  app: ReturnType<typeof createApiApp>,
  path: string,
  body: unknown,
): Promise<Response> {
  return Promise.resolve(
    app.request(path, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify(body),
    }),
  );
}

describe("会话重命名接口", () => {
  it("要求 Bearer 令牌", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents/demo/chat/sessions/newer", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: "新名称" }),
    });

    expect(response.status).toBe(401);
  });

  it("设置自定义名称，规范化并返回与列表一致的会话摘要", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await patch(
      app,
      "/api/agents/demo/chat/sessions/newer",
      { name: "  我的\n\n会话\t名称  " },
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      session: Record<string, unknown>;
    };
    expect(body).toEqual({
      session: {
        id: "newer",
        name: "我的 会话 名称",
        nameSource: "custom",
        createdAt: "2026-12-15T09:30:00.000Z",
        running: false,
      },
    });
    expect(Object.keys(body.session).sort()).toEqual([
      "createdAt",
      "id",
      "name",
      "nameSource",
      "running",
    ]);

    const list = await app.request("/api/agents/demo/chat/sessions", {
      headers: headers(),
    });
    const listBody = (await list.json()) as {
      sessions: Array<Record<string, unknown>>;
    };
    expect(listBody.sessions[0]).toEqual(body.session);
  });

  it("name 为 null 时追加空名称恢复默认名称", async () => {
    const { ctx, sessionsRoot } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await patch(
      app,
      "/api/agents/demo/chat/sessions/newer",
      { name: null },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      session: {
        id: "newer",
        name: "最新的消息",
        nameSource: "default",
        createdAt: "2026-12-15T09:30:00.000Z",
        running: false,
      },
    });

    const content = await readFile(join(sessionsRoot, "newer.jsonl"), "utf8");
    const last = JSON.parse(content.trim().split("\n").at(-1)!) as Record<
      string,
      unknown
    >;
    expect(last).toMatchObject({ type: "session_info", name: "" });

    const list = await app.request("/api/agents/demo/chat/sessions", {
      headers: headers(),
    });
    const listBody = (await list.json()) as {
      sessions: Array<{ id: string; name: string; nameSource: string }>;
    };
    expect(listBody.sessions[0]).toMatchObject({
      id: "newer",
      name: "最新的消息",
      nameSource: "default",
    });
  });

  it("接受 80 个 Unicode 码点的名称", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });
    const name = "🐻".repeat(80);

    const response = await patch(
      app,
      "/api/agents/demo/chat/sessions/newer",
      { name },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      session: { name, nameSource: "custom" },
    });
  });

  it("非法请求体返回 400 INVALID_REQUEST_BODY", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    for (const body of [
      {},
      { name: "名称", extra: true },
      { name: 123 },
      { name: ["名称"] },
      { name: { value: "名称" } },
      { name: true },
    ]) {
      const response = await patch(
        app,
        "/api/agents/demo/chat/sessions/newer",
        body,
      );
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: "INVALID_REQUEST_BODY" },
      });
    }
  });

  it("空白或超长名称返回 400 INVALID_SESSION_NAME 且不写入文件", async () => {
    const { ctx, sessionsRoot } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });
    const before = await readFile(join(sessionsRoot, "newer.jsonl"), "utf8");

    for (const name of ["", "   \n\t ", "x".repeat(81), "🐻".repeat(81)]) {
      const response = await patch(
        app,
        "/api/agents/demo/chat/sessions/newer",
        { name },
      );
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        error: { code: string; message: string; hint?: string };
      };
      expect(body.error.code).toBe("INVALID_SESSION_NAME");
      expect(body.error.message).toMatch(/[一-鿿]/);
      expect(body.error.hint).toMatch(/[一-鿿]/);
    }

    expect(await readFile(join(sessionsRoot, "newer.jsonl"), "utf8")).toBe(
      before,
    );
  });

  it("非法会话 id、会话不存在、Agent 不存在返回对应错误", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const invalidId = await patch(
      app,
      "/api/agents/demo/chat/sessions/bad%2Fid",
      { name: "名称" },
    );
    expect(invalidId.status).toBe(400);
    expect(await invalidId.json()).toMatchObject({
      error: { code: "INVALID_SESSION_ID" },
    });

    const missingSession = await patch(
      app,
      "/api/agents/demo/chat/sessions/missing",
      { name: "名称" },
    );
    expect(missingSession.status).toBe(404);
    expect(await missingSession.json()).toMatchObject({
      error: { code: "CHAT_SESSION_NOT_FOUND" },
    });

    const missingAgent = await patch(
      app,
      "/api/agents/missing/chat/sessions/newer",
      { name: "名称" },
    );
    expect(missingAgent.status).toBe(404);
    expect(await missingAgent.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });
  });

  it("运行中的会话可改名且不影响运行状态与历史读取", async () => {
    const { ctx } = await setupAgent();
    let finishTurn: (() => void) | undefined;
    const driver: ChatDriver = {
      async readHistory(
        _input: ReadHistoryInput,
      ): Promise<HistoryPage> {
        return {
          items: [
            {
              type: "assistant_message",
              id: "a1:assistant",
              text: "运行中的回复",
              createdAt: "2026-12-16T00:00:00.000Z",
            },
          ],
        };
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

    const response = await patch(
      app,
      "/api/agents/demo/chat/sessions/newer",
      { name: "运行中改名" },
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      session: {
        id: "newer",
        name: "运行中改名",
        nameSource: "custom",
        createdAt: "2026-12-15T09:30:00.000Z",
        running: true,
      },
    });

    const history = await app.request(
      "/api/agents/demo/chat/sessions/newer/messages",
      { headers: headers() },
    );
    expect(history.status).toBe(200);
    expect(await history.json()).toEqual({
      items: [
        {
          type: "assistant_message",
          id: "a1:assistant",
          text: "运行中的回复",
          createdAt: "2026-12-16T00:00:00.000Z",
        },
      ],
      running: true,
    });

    const list = await app.request("/api/agents/demo/chat/sessions", {
      headers: headers(),
    });
    const listBody = (await list.json()) as {
      sessions: Array<{ id: string; name: string; running: boolean }>;
    };
    expect(listBody.sessions.find((session) => session.id === "newer")).toEqual(
      expect.objectContaining({
        id: "newer",
        name: "运行中改名",
        running: true,
      }),
    );

    finishTurn?.();
    await turn.done;
  });

  it("并发改名以最后一次写入为准", async () => {
    const { ctx, sessionsRoot } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN });

    const responses = await Promise.all([
      patch(app, "/api/agents/demo/chat/sessions/newer", { name: "并发一" }),
      patch(app, "/api/agents/demo/chat/sessions/newer", { name: "并发二" }),
    ]);
    expect(responses.map((response) => response.status)).toEqual([200, 200]);

    const content = await readFile(join(sessionsRoot, "newer.jsonl"), "utf8");
    const infoNames = content
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((line) => line.type === "session_info")
      .map((line) => line.name);
    const lastWritten = infoNames.at(-1);

    const list = await app.request("/api/agents/demo/chat/sessions", {
      headers: headers(),
    });
    const listBody = (await list.json()) as {
      sessions: Array<{ id: string; name: string }>;
    };
    expect(listBody.sessions[0]).toMatchObject({
      id: "newer",
      name: lastWritten,
    });
  });
});
