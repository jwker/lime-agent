import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import {
  createAgent,
  type ChatEvent,
  type CoreContext,
  type DirectModelContextMessage,
  type DirectModelDescriptor,
  type DirectModelRuntime,
  type DirectModelStreamRequest,
  type DirectModelStreamResult,
} from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "direct-model-test-token";
const DEFAULT_MODEL = "anthropic/claude-sonnet-5";

interface StreamCall {
  request: DirectModelStreamRequest;
  onDelta: (delta: string) => void;
}

type StreamHandler = (
  request: DirectModelStreamRequest,
  onDelta: (delta: string) => void,
) => Promise<DirectModelStreamResult>;

class FakeDirectRuntime implements DirectModelRuntime {
  readonly resolveCalls: Array<{
    reference: string;
    env?: NodeJS.ProcessEnv;
    userConfigDir?: string;
  }> = [];
  readonly streamCalls: StreamCall[] = [];
  private readonly handlers: StreamHandler[] = [];

  enqueue(...handlers: StreamHandler[]): void {
    this.handlers.push(...handlers);
  }

  async resolveModel(
    reference: string,
    options: { env?: NodeJS.ProcessEnv; userConfigDir?: string } = {},
  ): Promise<DirectModelDescriptor> {
    this.resolveCalls.push({
      reference,
      ...(options.env === undefined ? {} : { env: options.env }),
      ...(options.userConfigDir === undefined
        ? {}
        : { userConfigDir: options.userConfigDir }),
    });
    return {
      reference,
      provider: "anthropic",
      modelId: "claude-sonnet-5",
    };
  }

  async stream(
    request: DirectModelStreamRequest,
    onDelta: (delta: string) => void,
  ): Promise<DirectModelStreamResult> {
    this.streamCalls.push({ request, onDelta });
    const handler = this.handlers.shift();
    if (handler === undefined) {
      return { status: "failed", errorMessage: "没有配置假模型响应。" };
    }
    return handler(request, onDelta);
  }
}

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-direct-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { root, ownerId: "local" };
}

function authHeaders(json = false): Record<string, string> {
  return {
    Authorization: `Bearer ${TOKEN}`,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

async function setupEnv(ctx: CoreContext): Promise<NodeJS.ProcessEnv> {
  const agentDir = join(ctx.root, "pi-agent");
  await mkdir(agentDir, { recursive: true });
  return {
    LIME_DEFAULT_MODEL: DEFAULT_MODEL,
    PI_CODING_AGENT_DIR: agentDir,
  };
}

function parseSse(text: string): Array<{ event: string; data: ChatEvent }> {
  return text
    .split("\n\n")
    .filter((block) => block.trim().length > 0)
    .map((block) => {
      const lines = block.split("\n");
      expect(lines).toHaveLength(2);
      expect(lines[0]!.startsWith("event: ")).toBe(true);
      expect(lines[1]!.startsWith("data: ")).toBe(true);
      return {
        event: lines[0]!.slice("event: ".length),
        data: JSON.parse(lines[1]!.slice("data: ".length)) as ChatEvent,
      };
    });
}

async function waitFor(predicate: () => boolean | Promise<boolean>): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("condition not met");
}

async function onlyDirectSessionId(ctx: CoreContext): Promise<string> {
  const dir = join(ctx.root, "direct-model", "sessions");
  const files = (await readdir(dir)).filter((name) => name.endsWith(".jsonl"));
  expect(files).toHaveLength(1);
  return files[0]!.slice(0, -".jsonl".length);
}

function sendMessage(
  app: ReturnType<typeof createApiApp>,
  body: Record<string, unknown>,
): Promise<Response> {
  return Promise.resolve(
    app.request("/api/agents/direct-model/chat/messages", {
      method: "POST",
      headers: authHeaders(true),
      body: JSON.stringify(body),
    }),
  );
}

describe("内置直连模型 Agent", () => {
  it("GET /api/agents 把内置直连模型放在首位并带元数据，用户 Agent 保持排序", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "writer",
      name: "写作助手",
      model: "anthropic/claude-sonnet-5",
      prompt: "写作。",
    });
    await createAgent(ctx, {
      id: "coder",
      name: "代码评审",
      model: "openai/gpt-5.1",
      prompt: "评审。",
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents", {
      headers: authHeaders(),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      agents: Array<Record<string, unknown>>;
    };
    expect(body.agents.map((agent) => agent.id)).toEqual([
      "direct-model",
      "coder",
      "writer",
    ]);
    expect(body.agents[0]).toEqual({
      id: "direct-model",
      name: "直连模型",
      description: "直接调用大模型，不加载工具、技能或系统提示词",
      icon: "💬",
      builtIn: true,
      readOnly: true,
      feature: "direct-model",
    });
    expect(body.agents[1]).toEqual({
      id: "coder",
      name: "代码评审",
      description: "",
      model: "openai/gpt-5.1",
    });
  });

  it("GET /api/agents/direct-model 返回只读描述而不是可编辑配置", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents/direct-model", {
      headers: authHeaders(),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as { agent: Record<string, unknown> };
    expect(body).toEqual({
      agent: {
        id: "direct-model",
        name: "直连模型",
        description: "直接调用大模型，不加载工具、技能或系统提示词",
        icon: "💬",
        builtIn: true,
        readOnly: true,
        feature: "direct-model",
      },
    });
    expect(body.agent).not.toHaveProperty("config");
    expect(body.agent).not.toHaveProperty("unknownFields");
  });

  it("创建、修改、删除、同步、复制都拒绝内置直连模型", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      name: "演示",
      model: DEFAULT_MODEL,
      prompt: "演示。",
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const create = await app.request("/api/agents", {
      method: "POST",
      headers: authHeaders(true),
      body: JSON.stringify({
        id: "direct-model",
        model: DEFAULT_MODEL,
        prompt: "尝试覆盖内置 Agent。",
      }),
    });
    expect(create.status).toBe(409);
    const createBody = (await create.json()) as {
      error: { code: string; message: string; hint?: string };
    };
    expect(createBody.error.code).toBe("BUILTIN_AGENT_ID_RESERVED");
    expect(createBody.error.message).toContain("直连模型");
    expect(createBody.error.message).toMatch(/[一-鿿]/);

    const update = await app.request("/api/agents/direct-model", {
      method: "PATCH",
      headers: authHeaders(true),
      body: JSON.stringify({ name: "改名" }),
    });
    expect(update.status).toBe(403);
    expect(await update.json()).toMatchObject({
      error: { code: "BUILTIN_AGENT_READ_ONLY" },
    });

    const remove = await app.request("/api/agents/direct-model", {
      method: "DELETE",
      headers: authHeaders(),
    });
    expect(remove.status).toBe(403);
    expect(await remove.json()).toMatchObject({
      error: { code: "BUILTIN_AGENT_READ_ONLY" },
    });

    const sync = await app.request("/api/agents/direct-model/sync", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(sync.status).toBe(403);
    expect(await sync.json()).toMatchObject({
      error: { code: "BUILTIN_AGENT_READ_ONLY" },
    });

    const copySource = await app.request("/api/agents/direct-model/copy", {
      method: "POST",
      headers: authHeaders(true),
      body: JSON.stringify({ targetId: "copy" }),
    });
    expect(copySource.status).toBe(403);
    expect(await copySource.json()).toMatchObject({
      error: { code: "BUILTIN_AGENT_READ_ONLY" },
    });

    const copyTarget = await app.request("/api/agents/demo/copy", {
      method: "POST",
      headers: authHeaders(true),
      body: JSON.stringify({ targetId: "direct-model" }),
    });
    expect(copyTarget.status).toBe(409);
    expect(await copyTarget.json()).toMatchObject({
      error: { code: "BUILTIN_AGENT_ID_RESERVED" },
    });

    const list = await app.request("/api/agents", { headers: authHeaders() });
    const listBody = (await list.json()) as {
      agents: Array<{ id: string; name: string }>;
    };
    expect(listBody.agents.map((agent) => agent.id)).toEqual([
      "direct-model",
      "demo",
    ]);
    expect(listBody.agents[0]!.name).toBe("直连模型");
  });

  it("旧 agents/direct-model 目录被内置 Agent 遮蔽且原样保留，不参与 workspace 流程", async () => {
    const ctx = await tempContext();
    const legacyDir = join(ctx.root, "agents", "direct-model");
    await mkdir(legacyDir, { recursive: true });
    const legacyConfig = JSON.stringify({
      id: "direct-model",
      name: "旧目录直连模型",
      model: DEFAULT_MODEL,
      prompt: "旧目录提示词",
    });
    await writeFile(join(legacyDir, "agent.json"), legacyConfig, "utf8");
    const app = createApiApp({ ctx, token: TOKEN });

    const list = await app.request("/api/agents", { headers: authHeaders() });
    const listBody = (await list.json()) as {
      agents: Array<{ id: string; name: string; builtIn?: boolean }>;
    };
    expect(listBody.agents).toEqual([
      expect.objectContaining({
        id: "direct-model",
        name: "直连模型",
        builtIn: true,
      }),
    ]);

    const detail = await app.request("/api/agents/direct-model", {
      headers: authHeaders(),
    });
    expect(await detail.json()).toMatchObject({
      agent: { name: "直连模型", readOnly: true },
    });

    const tree = await app.request(
      "/api/agents/direct-model/workspace/tree",
      { headers: authHeaders() },
    );
    expect(tree.status).toBe(403);
    expect(await tree.json()).toMatchObject({
      error: { code: "BUILTIN_AGENT_NO_CONFIG" },
    });

    expect(await readFile(join(legacyDir, "agent.json"), "utf8")).toBe(
      legacyConfig,
    );
  });

  it("未配置默认模型时返回 400 且不解析模型、不创建会话", async () => {
    const ctx = await tempContext();
    const agentDir = join(ctx.root, "empty-pi-agent");
    await mkdir(agentDir, { recursive: true });
    const runtime = new FakeDirectRuntime();
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env: { PI_CODING_AGENT_DIR: agentDir },
      directModelRuntime: runtime,
    });

    const response = await sendMessage(app, { message: "你好" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: "DIRECT_MODEL_NOT_CONFIGURED" },
    });
    expect(runtime.resolveCalls).toEqual([]);
    expect(runtime.streamCalls).toEqual([]);
    expect(await readdir(ctx.root)).toEqual(["empty-pi-agent"]);

    const missingSession = await sendMessage(app, {
      message: "你好",
      sessionId: "agent-direct-model-20260101000000-missing",
    });
    expect(missingSession.status).toBe(404);
    expect(await missingSession.json()).toMatchObject({
      error: { code: "CHAT_SESSION_NOT_FOUND" },
    });
    expect(runtime.resolveCalls).toEqual([]);
    expect(runtime.streamCalls).toEqual([]);
    expect(await readdir(ctx.root)).toEqual(["empty-pi-agent"]);
  });

  it("流式返回只含 user/assistant 回合，持久化到直连目录并支持列表与重命名", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    runtime.enqueue(
      async (_request, onDelta) => {
        onDelta("回答");
        onDelta("一");
        return { status: "completed", text: "回答一" };
      },
      async (_request, onDelta) => {
        onDelta("回答二");
        return { status: "completed", text: "回答二" };
      },
    );
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const first = await sendMessage(app, { message: "问题一" });
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toContain("text/event-stream");
    const firstEvents = parseSse(await first.text());
    const turnStart = firstEvents.find((entry) => entry.event === "turn_start");
    expect(turnStart).toBeDefined();
    if (turnStart?.data.type !== "turn_start") {
      throw new Error("missing turn_start");
    }
    const sessionId = turnStart.data.sessionId;
    expect(firstEvents.map((entry) => entry.event)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "item_delta",
      "item_end",
      "turn_end",
    ]);
    expect(firstEvents[0]!.data).toMatchObject({
      type: "turn_start",
      sessionId,
      userItem: { type: "user_message", text: "问题一" },
    });
    expect(firstEvents.at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "completed",
    });
    expect(
      firstEvents
        .map((entry) => entry.data)
        .filter((event) => event.type === "item_start")
        .map((event) => (event.type === "item_start" ? event.item.type : "")),
    ).toEqual(["assistant_message"]);
    expect(q(firstEvents)).toBe("回答一");

    const sessionPath = join(
      ctx.root,
      "direct-model",
      "sessions",
      `${sessionId}.jsonl`,
    );
    const lines = (await readFile(sessionPath, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(lines[0]).toMatchObject({
      type: "session",
      version: 3,
      id: sessionId,
    });
    expect(lines[1]).toMatchObject({
      type: "message",
      parentId: null,
    });

    expect(runtime.resolveCalls).toHaveLength(1);
    expect(runtime.resolveCalls[0]!.reference).toBe(DEFAULT_MODEL);
    expect(runtime.streamCalls).toHaveLength(1);
    const firstRequest = runtime.streamCalls[0]!.request;
    expect(firstRequest.model).toMatchObject({ reference: DEFAULT_MODEL });
    expect(firstRequest.messages).toEqual([
      { role: "user", content: "问题一" },
    ]);
    expect(Object.keys(firstRequest)).not.toContain("systemPrompt");
    expect(Object.keys(firstRequest)).not.toContain("tools");

    const second = await sendMessage(app, {
      message: "问题二",
      sessionId,
    });
    expect(second.status).toBe(200);
    expect(parseSse(await second.text()).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "completed",
    });
    const secondMessages: readonly DirectModelContextMessage[] =
      runtime.streamCalls[1]!.request.messages;
    expect(secondMessages).toEqual([
      { role: "user", content: "问题一" },
      { role: "assistant", content: "回答一" },
      { role: "user", content: "问题二" },
    ]);
    expect(Object.keys(runtime.streamCalls[1]!.request)).not.toContain(
      "systemPrompt",
    );
    expect(Object.keys(runtime.streamCalls[1]!.request)).not.toContain(
      "tools",
    );

    const history = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    expect(history.status).toBe(200);
    const historyBody = (await history.json()) as {
      items: Array<{ type: string; text?: string }>;
      running: boolean;
    };
    expect(historyBody.running).toBe(false);
    expect(historyBody.items.map((item) => item.type)).toEqual([
      "user_message",
      "assistant_message",
      "user_message",
      "assistant_message",
    ]);
    expect(historyBody.items.map((item) => item.text)).toEqual([
      "问题一",
      "回答一",
      "问题二",
      "回答二",
    ]);

    const pageOne = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages?limit=2`,
      { headers: authHeaders() },
    );
    const pageOneBody = (await pageOne.json()) as {
      items: Array<{ text?: string }>;
      nextCursor?: string;
    };
    expect(pageOneBody.items.map((item) => item.text)).toEqual([
      "问题二",
      "回答二",
    ]);
    expect(pageOneBody.nextCursor).toBeTypeOf("string");
    const pageTwo = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages?limit=2&before=${encodeURIComponent(pageOneBody.nextCursor!)}`,
      { headers: authHeaders() },
    );
    const pageTwoBody = (await pageTwo.json()) as {
      items: Array<{ text?: string }>;
      nextCursor?: string;
    };
    expect(pageTwoBody.items.map((item) => item.text)).toEqual([
      "问题一",
      "回答一",
    ]);
    expect(pageTwoBody.nextCursor).toBeUndefined();

    const rename = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}`,
      {
        method: "PATCH",
        headers: authHeaders(true),
        body: JSON.stringify({ name: "直连重命名" }),
      },
    );
    expect(rename.status).toBe(200);
    expect(await rename.json()).toMatchObject({
      session: { id: sessionId, name: "直连重命名", nameSource: "custom" },
    });

    const all = await app.request("/api/chat/sessions", {
      headers: authHeaders(),
    });
    const allBody = (await all.json()) as {
      sessions: Array<{
        id: string;
        name: string;
        agent: { id: string; name: string; icon?: string };
      }>;
    };
    expect(allBody.sessions).toHaveLength(1);
    expect(allBody.sessions[0]).toMatchObject({
      id: sessionId,
      name: "直连重命名",
      agent: { id: "direct-model", name: "直连模型", icon: "💬" },
    });

    const perAgent = await app.request(
      "/api/agents/direct-model/chat/sessions",
      { headers: authHeaders() },
    );
    expect(await perAgent.json()).toMatchObject({
      sessions: [{ id: sessionId, name: "直连重命名" }],
    });

    await expect(access(join(ctx.root, "agents"))).rejects.toThrow();
  });

  it("失败和取消的回合不会进入后续模型上下文，历史仍记录错误", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    runtime.enqueue(
      async (_request, onDelta) => {
        onDelta("成功回答");
        return { status: "completed", text: "成功回答" };
      },
      async () => ({
        status: "failed",
        errorMessage: "模型暂时不可用",
        errorCode: "MODEL_ERROR",
      }),
      async (_request, onDelta) => {
        onDelta("最后回答");
        return { status: "completed", text: "最后回答" };
      },
    );
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const first = await sendMessage(app, { message: "成功问题" });
    const firstEvents = parseSse(await first.text());
    const turnStart = firstEvents.find((entry) => entry.event === "turn_start");
    if (turnStart?.data.type !== "turn_start") throw new Error("no session");
    const sessionId = turnStart.data.sessionId;

    const failed = await sendMessage(app, {
      message: "失败问题",
      sessionId,
    });
    const failedEvents = parseSse(await failed.text());
    expect(failedEvents.map((entry) => entry.event)).toEqual([
      "turn_start",
      "error",
      "turn_end",
    ]);
    expect(failedEvents.at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "failed",
    });

    const third = await sendMessage(app, {
      message: "成功问题二",
      sessionId,
    });
    expect(parseSse(await third.text()).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "completed",
    });
    expect(runtime.streamCalls[2]!.request.messages).toEqual([
      { role: "user", content: "成功问题" },
      { role: "assistant", content: "成功回答" },
      { role: "user", content: "成功问题二" },
    ]);

    const history = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const historyBody = (await history.json()) as {
      items: Array<{ type: string; message?: string; text?: string }>;
    };
    expect(historyBody.items.map((item) => item.type)).toEqual([
      "user_message",
      "assistant_message",
      "user_message",
      "error",
      "user_message",
      "assistant_message",
    ]);
    expect(
      historyBody.items.find((item) => item.type === "error"),
    ).toMatchObject({ message: "模型暂时不可用", code: "MODEL_ERROR" });
  });

  it("支持停止回合、取消语义和同一会话运行锁", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    runtime.enqueue(async (_request, onDelta) => {
      onDelta("部分回答");
      return new Promise<DirectModelStreamResult>(() => {});
    });
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const first = await sendMessage(app, { message: "请停止" });
    expect(first.status).toBe(200);
    await waitFor(() => runtime.streamCalls.length === 1);
    const sessionId = await onlyDirectSessionId(ctx);

    const busy = await sendMessage(app, { message: "并发", sessionId });
    expect(busy.status).toBe(409);
    expect(await busy.json()).toMatchObject({
      error: { code: "SESSION_BUSY" },
    });

    const cancel = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/cancel`,
      { method: "POST", headers: authHeaders() },
    );
    expect(cancel.status).toBe(200);
    expect(await cancel.json()).toEqual({ cancelled: true });

    const events = parseSse(await first.text());
    expect(events.at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "cancelled",
    });
    expect(events.some((entry) => entry.event === "item_end")).toBe(true);
    expect(runtime.streamCalls[0]!.request.signal.aborted).toBe(true);

    const history = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const historyBody = (await history.json()) as {
      items: Array<{ type: string; text?: string }>;
      running: boolean;
    };
    expect(historyBody.running).toBe(false);
    expect(historyBody.items.map((item) => item.type)).toEqual([
      "user_message",
      "assistant_message",
    ]);
    expect(historyBody.items[1]!.text).toBe("部分回答");

    const again = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/cancel`,
      { method: "POST", headers: authHeaders() },
    );
    expect(await again.json()).toEqual({ cancelled: false });
  });
});

function q(events: Array<{ event: string; data: ChatEvent }>): string {
  return events
    .filter(
      (entry) =>
        entry.event === "item_end" &&
        entry.data.type === "item_end" &&
        entry.data.item.type === "assistant_message",
    )
    .map((entry) =>
      entry.data.type === "item_end" &&
      entry.data.item.type === "assistant_message"
        ? entry.data.item.text
        : "",
    )
    .join("");
}
