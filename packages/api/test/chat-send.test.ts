import { mkdir, mkdtemp, realpath, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import {
  ChatService,
  LimeError,
  createAgent,
  logsDir,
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

const TOKEN = "send-test-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-send-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { root, ownerId: "local" };
}

function headers(): Record<string, string> {
  return { Authorization: `Bearer ${TOKEN}` };
}

function sessionFile(id: string, cwd: string): string {
  return (
    JSON.stringify({
      type: "session",
      version: 3,
      id,
      timestamp: "2026-12-16T00:00:00.000Z",
      cwd,
    }) + "\n"
  );
}

interface DriverTurn {
  input: CreateTurnInput;
  listener: (event: ChatEvent) => void;
  abortCalls: number;
  doneResolve: () => void;
  doneReject: (error: unknown) => void;
  finish: (events: ChatEvent[]) => void;
}

class FakeDriver implements ChatDriver {
  readonly turns: DriverTurn[] = [];
  prepareError: unknown;
  holdDone = false;

  async readHistory(_input: ReadHistoryInput): Promise<HistoryPage> {
    return { items: [] };
  }

  async createTurn(
    input: CreateTurnInput,
    listener: (event: ChatEvent) => void,
  ): Promise<ChatTurnHandle> {
    if (this.prepareError !== undefined) {
      throw this.prepareError;
    }
    let doneResolve = (): void => {};
    let doneReject = (_error: unknown): void => {};
    const done = new Promise<void>((resolve, reject) => {
      doneResolve = resolve;
      doneReject = reject;
    });
    const turn: DriverTurn = {
      input,
      listener,
      abortCalls: 0,
      doneResolve,
      doneReject,
      finish: (events) => {
        for (const event of events) {
          listener(event);
        }
        doneResolve();
      },
    };
    this.turns.push(turn);
    return {
      abort: async () => {
        turn.abortCalls += 1;
      },
      done,
    };
  }
}

async function setupAgent() {
  const ctx = await tempContext();
  await createAgent(ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "测试",
  });
  const workspace = await realpath(workspaceDir(ctx, "demo"));
  const sessionsRoot = sessionsDir(ctx, "demo");
  await mkdir(sessionsRoot, { recursive: true });
  for (const id of ["s1", "s2"]) {
    await writeFile(
      join(sessionsRoot, `${id}.jsonl`),
      sessionFile(id, workspace),
      "utf8",
    );
  }
  return { ctx, workspace, sessionsRoot };
}

async function readStreamText(response: Response): Promise<string> {
  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const result = await reader.read();
    if (result.done) break;
    text += decoder.decode(result.value, { stream: true });
  }
  text += decoder.decode();
  return text;
}

function parseSse(text: string): Array<{ event: string; data: ChatEvent }> {
  return text
    .split("\n\n")
    .filter((block) => block.trim().length > 0)
    .map((block) => {
      const lines = block.split("\n");
      expect(lines[0]!.startsWith("event: ")).toBe(true);
      expect(lines[1]!.startsWith("data: ")).toBe(true);
      expect(lines).toHaveLength(2);
      return {
        event: lines[0]!.slice("event: ".length),
        data: JSON.parse(lines[1]!.slice("data: ".length)) as ChatEvent,
      };
    });
}

async function waitFor(predicate: () => Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("condition not met");
}

describe("发送消息接口", () => {
  it("要求 Bearer 令牌", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });

    const response = await app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "你好" }),
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({
      error: { code: "UNAUTHORIZED", message: "访问令牌无效或缺失。" },
    });
  });

  it("请求体、空消息、非法会话 id、未知字段返回 400", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });

    const cases: Array<{ body: string; code: string }> = [
      { body: "[]", code: "INVALID_REQUEST_BODY" },
      { body: "not json", code: "INVALID_REQUEST_BODY" },
      { body: JSON.stringify({ message: 123 }), code: "INVALID_REQUEST_BODY" },
      {
        body: JSON.stringify({ message: "你好", sessionId: 5 }),
        code: "INVALID_REQUEST_BODY",
      },
      {
        body: JSON.stringify({ message: "你好", extra: true }),
        code: "INVALID_REQUEST_BODY",
      },
      {
        body: JSON.stringify({ message: "   \n\t" }),
        code: "EMPTY_CHAT_MESSAGE",
      },
      {
        body: JSON.stringify({ message: "你好", sessionId: "bad/id" }),
        code: "INVALID_SESSION_ID",
      },
    ];

    for (const item of cases) {
      const response = await app.request("/api/agents/demo/chat/messages", {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: item.body,
      });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        error: { code: item.code },
      });
    }
    expect(driver.turns).toHaveLength(0);
  });

  it("Agent 或会话不存在返回 404，错误信息经过根目录脱敏", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });

    const missingAgent = await app.request(
      "/api/agents/missing/chat/messages",
      {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({ message: "你好" }),
      },
    );
    expect(missingAgent.status).toBe(404);
    expect(await missingAgent.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });

    const missingSession = await app.request(
      "/api/agents/demo/chat/messages",
      {
        method: "POST",
        headers: { ...headers(), "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: "missing", message: "你好" }),
      },
    );
    expect(missingSession.status).toBe(404);
    expect(await missingSession.json()).toMatchObject({
      error: { code: "CHAT_SESSION_NOT_FOUND" },
    });

    driver.prepareError = new LimeError(`准备失败：${ctx.root}/agents/demo`, {
      code: "CHAT_TURN_START_FAILED",
      hint: `检查 ${ctx.root}`,
    });
    const failed = await app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "s1", message: "你好" }),
    });
    expect(failed.status).toBe(500);
    const failedBody = (await failed.json()) as {
      error: { message: string; hint?: string };
    };
    expect(failedBody.error.message).not.toContain(ctx.root);
    expect(failedBody.error.hint).not.toContain(ctx.root);
  });

  it("成功返回 SSE 响应，事件格式正确且按顺序结束", async () => {
    const { ctx, workspace } = await setupAgent();
    const driver = new FakeDriver();
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });
    const pending = app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ message: "请回答" }),
    });

    await waitFor(async () => driver.turns.length === 1);
    const response = await pending;
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/event-stream; charset=utf-8",
    );
    expect(response.headers.get("cache-control")).toBe("no-cache");
    expect(response.headers.get("content-encoding")).toBeNull();
    expect(response.headers.get("access-control-allow-origin")).toBeNull();

    const turn = driver.turns[0]!;
    expect(turn.input.message).toBe("请回答");
    expect(turn.input.sessionId).toBe(
      `agent-demo-${turn.input.sessionId.slice(11)}`,
    );
    expect(turn.input.cwd).toBe(workspace);
    expect(turn.input.sessionPath).toBeUndefined();

    const textPromise = readStreamText(response);
    turn.finish([
      {
        type: "item_start",
        item: { type: "assistant_message", id: "a1", text: "" },
      },
      { type: "item_delta", itemId: "a1", delta: "你好" },
      {
        type: "item_end",
        item: { type: "assistant_message", id: "a1", text: "你好！" },
      },
      { type: "turn_end", runId: turn.input.runId, status: "completed" },
    ]);
    const text = await textPromise;
    const events = parseSse(text);
    expect(events.map((entry) => entry.event)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "item_end",
      "turn_end",
    ]);
    expect(events[0]!.data).toMatchObject({
      type: "turn_start",
      runId: turn.input.runId,
      sessionId: turn.input.sessionId,
      userItem: {
        type: "user_message",
        text: "请回答",
      },
    });
    expect(events[4]!.data).toEqual({
      type: "turn_end",
      runId: turn.input.runId,
      status: "completed",
    });
    expect(text.endsWith("\n\n")).toBe(true);

    await waitFor(async () => {
      const dir = logsDir(ctx, "demo");
      try {
        const files = await readdir(dir);
        if (files.length === 0) return false;
        const content = await readFile(join(dir, files[0]!), "utf8");
        return content.includes("run_end");
      } catch {
        return false;
      }
    });
  });

  it("已有会话发送携带 sessionId，打开现有会话文件", async () => {
    const { ctx, sessionsRoot } = await setupAgent();
    const driver = new FakeDriver();
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });
    const pending = app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "s1", message: "继续" }),
    });
    await waitFor(async () => driver.turns.length === 1);
    const response = await pending;
    expect(response.status).toBe(200);
    const turn = driver.turns[0]!;
    expect(turn.input.sessionId).toBe("s1");
    expect(turn.input.sessionPath).toBe(join(sessionsRoot, "s1.jsonl"));

    const textPromise = readStreamText(response);
    turn.finish([
      { type: "turn_end", runId: turn.input.runId, status: "completed" },
    ]);
    const events = parseSse(await textPromise);
    expect(events[0]!.data).toMatchObject({
      type: "turn_start",
      sessionId: "s1",
    });
  });

  it("同一会话并发返回 409 SESSION_BUSY", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });

    const firstPending = app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "s1", message: "一" }),
    });
    await waitFor(async () => driver.turns.length === 1);
    const first = await firstPending;
    expect(first.status).toBe(200);

    const second = await app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "s1", message: "二" }),
    });
    expect(second.status).toBe(409);
    expect(await second.json()).toMatchObject({
      error: { code: "SESSION_BUSY" },
    });

    const textPromise = readStreamText(first);
    driver.turns[0]!.finish([
      { type: "turn_end", runId: driver.turns[0]!.input.runId, status: "completed" },
    ]);
    await textPromise;
  });

  it("事件流中的错误事件和失败结束正确输出", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: driver });
    const pending = app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "s1", message: "失败测试" }),
    });
    await waitFor(async () => driver.turns.length === 1);
    const response = await pending;
    const textPromise = readStreamText(response);
    const turn = driver.turns[0]!;
    turn.finish([
      {
        type: "error",
        item: {
          type: "error",
          id: "e1",
          message: "模型调用失败。",
          code: "MODEL_ERROR",
        },
      },
      { type: "turn_end", runId: turn.input.runId, status: "failed" },
    ]);
    const events = parseSse(await textPromise);
    expect(events.map((entry) => entry.event)).toEqual([
      "turn_start",
      "error",
      "turn_end",
    ]);
    expect(events[2]!.data).toMatchObject({ status: "failed" });
  });

  it("事件流失败错误经过路径和凭据脱敏，日志非零退出且不记录凭据", async () => {
    const { ctx, workspace } = await setupAgent();
    const secret = "sk-api-secret-987654321";
    const driver = new FakeDriver();
    const app = createApiApp({
      ctx,
      token: TOKEN,
      chatDriver: driver,
      env: { ANTHROPIC_API_KEY: secret },
    });
    const pending = app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "s1", message: "失败测试" }),
    });
    await waitFor(async () => driver.turns.length === 1);
    const response = await pending;
    const textPromise = readStreamText(response);
    const turn = driver.turns[0]!;
    turn.finish([
      {
        type: "item_start",
        item: { type: "assistant_message", id: "a1", text: "" },
      },
      { type: "item_delta", itemId: "a1", delta: "部分" },
      {
        type: "item_end",
        item: { type: "assistant_message", id: "a1", text: "部分" },
      },
      {
        type: "error",
        item: {
          type: "error",
          id: "e1",
          message: `模型调用失败：${secret} 路径 ${ctx.root}/agents/demo 工作区 ${workspace}`,
          code: "MODEL_ERROR",
        },
      },
      { type: "turn_end", runId: turn.input.runId, status: "failed" },
    ]);

    const events = parseSse(await textPromise);
    expect(events.map((entry) => entry.event)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "item_end",
      "error",
      "turn_end",
    ]);
    expect(events[3]!.data).toEqual({
      type: "item_end",
      item: { type: "assistant_message", id: "a1", text: "部分" },
    });
    const errorData = events[4]!.data;
    if (errorData.type !== "error") throw new Error("missing error event");
    expect(errorData.item.message).toContain("模型调用失败");
    expect(errorData.item.message).not.toContain(secret);
    expect(errorData.item.message).not.toContain(ctx.root);
    expect(errorData.item.message).not.toContain(workspace);
    expect(errorData.item.code).toBe("MODEL_ERROR");
    expect(events[5]!.data).toMatchObject({ status: "failed" });

    const dir = logsDir(ctx, "demo");
    const files = await readdir(dir);
    const contents: string[] = [];
    const records: Record<string, unknown>[] = [];
    for (const file of files) {
      const content = await readFile(join(dir, file), "utf8");
      contents.push(content);
      for (const line of content.trim().split("\n")) {
        if (line.length > 0) {
          records.push(JSON.parse(line) as Record<string, unknown>);
        }
      }
    }
    const finish = records.find((record) => record.event === "run_end");
    expect(finish).toBeDefined();
    expect(finish!.exitCode).not.toBe(0);
    const logsText = contents.join("\n");
    expect(logsText).not.toContain(secret);
    expect(logsText).not.toContain("模型调用失败");
  });

  it("发送前准备失败返回普通 JSON 错误，脱敏路径与凭据且不输出事件流", async () => {
    const { ctx } = await setupAgent();
    const secret = "sk-api-prep-secret-987654321";
    const driver = new FakeDriver();
    driver.prepareError = new LimeError(
      `准备失败：${ctx.root}/agents/demo ${secret}`,
      {
        code: "CHAT_TURN_START_FAILED",
        hint: `检查 ${ctx.root} 和 ${secret}`,
      },
    );
    const app = createApiApp({
      ctx,
      token: TOKEN,
      chatDriver: driver,
      env: { ANTHROPIC_API_KEY: secret },
    });

    const response = await app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "s1", message: "准备失败" }),
    });
    expect(response.status).toBe(500);
    expect(response.headers.get("content-type")).toContain("application/json");
    expect(response.headers.get("content-type")).not.toContain(
      "text/event-stream",
    );
    const text = await response.text();
    expect(text).not.toContain("event:");
    expect(text).not.toContain(ctx.root);
    expect(text).not.toContain(secret);
    const body = JSON.parse(text) as {
      error: { code: string; message: string; hint?: string };
    };
    expect(body.error.code).toBe("CHAT_TURN_START_FAILED");
    expect(body.error.message).toContain("准备失败");
    expect(body.error.hint).not.toContain(ctx.root);
    expect(body.error.hint).not.toContain(secret);
    expect(driver.turns).toHaveLength(0);
  });

  it("客户端断开事件流只取消订阅，不中止驱动回合", async () => {
    const { ctx, workspace } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });
    const app = createApiApp({
      ctx,
      token: TOKEN,
      chatDriver: driver,
      chatService: service,
    });
    const pending = app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "s1", message: "断开测试" }),
    });
    await waitFor(async () => driver.turns.length === 1);
    const response = await pending;
    const reader = response.body!.getReader();
    const first = await reader.read();
    expect(first.done).toBe(false);
    expect(new TextDecoder().decode(first.value)).toContain("event: turn_start");
    await reader.cancel();

    const turn = driver.turns[0]!;
    expect(turn.abortCalls).toBe(0);
    turn.finish([
      { type: "turn_end", runId: turn.input.runId, status: "completed" },
    ]);
    await waitFor(async () => !service.isRunning("demo", "s1"));
    expect(turn.abortCalls).toBe(0);
    expect(turn.input.cwd).toBe(workspace);
  });
});

describe("取消接口", () => {
  it("要求 Bearer 令牌", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: new FakeDriver() });

    const response = await app.request(
      "/api/agents/demo/chat/sessions/s1/cancel",
      { method: "POST" },
    );

    expect(response.status).toBe(401);
  });

  it("活动运行取消后事件流以取消收尾并写入非零结束日志", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });
    const app = createApiApp({
      ctx,
      token: TOKEN,
      chatDriver: driver,
      chatService: service,
    });
    const sendPending = app.request("/api/agents/demo/chat/messages", {
      method: "POST",
      headers: { ...headers(), "Content-Type": "application/json" },
      body: JSON.stringify({ sessionId: "s1", message: "停止测试" }),
    });
    await waitFor(async () => driver.turns.length === 1);
    const response = await sendPending;
    const textPromise = readStreamText(response);
    const turn = driver.turns[0]!;

    const cancelPending = app.request(
      "/api/agents/demo/chat/sessions/s1/cancel",
      { method: "POST", headers: headers() },
    );
    await waitFor(async () => turn.abortCalls === 1);
    turn.finish([
      {
        type: "item_start",
        item: { type: "assistant_message", id: "a1", text: "" },
      },
      { type: "item_delta", itemId: "a1", delta: "部分" },
      {
        type: "item_end",
        item: { type: "assistant_message", id: "a1", text: "部分" },
      },
      { type: "turn_end", runId: turn.input.runId, status: "cancelled" },
    ]);

    const cancelResponse = await cancelPending;
    expect(cancelResponse.status).toBe(200);
    expect(await cancelResponse.json()).toEqual({ cancelled: true });

    const events = parseSse(await textPromise);
    expect(events.map((entry) => entry.event)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "item_end",
      "turn_end",
    ]);
    expect(events.at(-1)!.data).toEqual({
      type: "turn_end",
      runId: turn.input.runId,
      status: "cancelled",
    });

    const dir = logsDir(ctx, "demo");
    const files = await readdir(dir);
    const records: Record<string, unknown>[] = [];
    for (const file of files) {
      const content = await readFile(join(dir, file), "utf8");
      for (const line of content.trim().split("\n")) {
        if (line.length > 0) {
          records.push(JSON.parse(line) as Record<string, unknown>);
        }
      }
    }
    const finish = records.find((record) => record.event === "run_end");
    expect(finish).toBeDefined();
    expect(finish!.exitCode).not.toBe(0);

    const again = await app.request(
      "/api/agents/demo/chat/sessions/s1/cancel",
      { method: "POST", headers: headers() },
    );
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ cancelled: false });
  });

  it("没有活动运行或会话文件不存在时幂等返回 cancelled: false", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: new FakeDriver() });

    for (const sessionId of ["s1", "never-created"]) {
      const response = await app.request(
        `/api/agents/demo/chat/sessions/${sessionId}/cancel`,
        { method: "POST", headers: headers() },
      );
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ cancelled: false });
    }
  });

  it("非法会话 id 返回 400，Agent 不存在返回 404", async () => {
    const { ctx } = await setupAgent();
    const app = createApiApp({ ctx, token: TOKEN, chatDriver: new FakeDriver() });

    const invalid = await app.request(
      "/api/agents/demo/chat/sessions/bad%2Fid/cancel",
      { method: "POST", headers: headers() },
    );
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: { code: "INVALID_SESSION_ID" },
    });

    const missing = await app.request(
      "/api/agents/missing/chat/sessions/s1/cancel",
      { method: "POST", headers: headers() },
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });
  });
});

describe("运行中历史状态", () => {
  it("会话列表和已有会话历史携带 running 标记，运行中未落盘的新会话返回空历史", async () => {
    const { ctx } = await setupAgent();
    const driver = new FakeDriver();
    const service = new ChatService({ ctx, driver });
    const app = createApiApp({
      ctx,
      token: TOKEN,
      chatDriver: driver,
      chatService: service,
    });
    const existing = await service.startTurn({
      agentId: "demo",
      sessionId: "s1",
      message: "运行中",
    });
    const fresh = await service.startTurn({
      agentId: "demo",
      message: "新会话",
    });

    const listResponse = await app.request("/api/agents/demo/chat/sessions", {
      headers: headers(),
    });
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      sessions: Array<{ id: string; running: boolean }>;
    };
    expect(
      Object.fromEntries(
        listBody.sessions.map((session) => [session.id, session.running]),
      ),
    ).toEqual({ s1: true, s2: false });

    const existingHistory = await app.request(
      "/api/agents/demo/chat/sessions/s1/messages",
      { headers: headers() },
    );
    expect(existingHistory.status).toBe(200);
    expect(await existingHistory.json()).toEqual({
      items: [],
      running: true,
    });

    const freshHistory = await app.request(
      `/api/agents/demo/chat/sessions/${fresh.sessionId}/messages`,
      { headers: headers() },
    );
    expect(freshHistory.status).toBe(200);
    expect(await freshHistory.json()).toEqual({
      items: [],
      running: true,
    });

    for (const turn of [existing, fresh]) {
      const driverTurn = driver.turns.find(
        (entry) => entry.input.sessionId === turn.sessionId,
      )!;
      driverTurn.finish([
        {
          type: "turn_end",
          runId: turn.runId,
          status: "completed",
        },
      ]);
    }
    await Promise.all([existing.done, fresh.done]);
  });
});

