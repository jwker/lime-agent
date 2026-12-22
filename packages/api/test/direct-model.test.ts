import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import {
  LimeError,
  PiDirectModelRuntime,
  createAgent,
  splitModel,
  type ChatEvent,
  type CoreContext,
  type DirectModelContextMessage,
  type DirectModelDescriptor,
  type DirectModelRuntime,
  type DirectModelStreamRequest,
  type DirectModelStreamResult,
  type PiSdkModule,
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
  readonly unavailable = new Map<string, string>();
  private readonly handlers: StreamHandler[] = [];

  enqueue(...handlers: StreamHandler[]): void {
    this.handlers.push(...handlers);
  }

  markUnavailable(
    reference: string,
    code: "MODEL_NOT_FOUND" | "MODEL_CREDENTIALS_MISSING" =
      "MODEL_CREDENTIALS_MISSING",
  ): void {
    this.unavailable.set(reference, code);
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
    const { provider, modelId } = splitModel(reference);
    const failureCode = this.unavailable.get(reference);
    if (failureCode !== undefined) {
      throw new LimeError(`模型不可用：${reference}。`, {
        code: failureCode,
      });
    }
    return {
      reference,
      provider,
      modelId,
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
      type: "custom",
      customType: "lime.direct.model",
      data: { model: DEFAULT_MODEL },
      parentId: null,
    });
    const firstUserLine = lines.find(
      (line) =>
        line.type === "message" &&
        typeof line.message === "object" &&
        line.message !== null &&
        (line.message as Record<string, unknown>).role === "user",
    );
    expect(firstUserLine).toBeDefined();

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
      "error",
    ]);
    expect(historyBody.items[1]!.text).toBe("部分回答");
    expect(historyBody.items[2]).toMatchObject({
      message: "回合已取消。",
      code: "CHAT_TURN_CANCELLED",
    });

    const again = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/cancel`,
      { method: "POST", headers: authHeaders() },
    );
    expect(await again.json()).toEqual({ cancelled: false });

    runtime.enqueue(async () => ({ status: "completed", text: "取消后回答" }));
    const next = await sendMessage(app, {
      message: "取消后的新问题",
      sessionId,
    });
    expect(next.status).toBe(200);
    expect(parseSse(await next.text()).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "completed",
    });
    expect(runtime.streamCalls[1]!.request.messages).toEqual([
      { role: "user", content: "取消后的新问题" },
    ]);
  });

  it("默认模型按上次成功直连模型优先，失败/取消不更新，不可用时回退系统默认", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const initial = await app.request("/api/agents/direct-model/chat/defaults", {
      headers: authHeaders(),
    });
    expect(initial.status).toBe(200);
    expect(await initial.json()).toEqual({ model: DEFAULT_MODEL });

    const lastSuccessful = "openai/gpt-5.1";
    runtime.enqueue(async () => ({ status: "completed", text: "回答一" }));
    const first = await sendMessage(app, {
      message: "问题一",
      model: lastSuccessful,
    });
    const firstEvents = parseSse(await first.text());
    const firstStart = firstEvents.find((entry) => entry.event === "turn_start");
    expect(firstStart?.data.type).toBe("turn_start");
    if (firstStart?.data.type !== "turn_start") {
      throw new Error("missing turn_start");
    }
    const sessionId = firstStart.data.sessionId;

    const afterSuccess = await app.request(
      "/api/agents/direct-model/chat/defaults",
      { headers: authHeaders() },
    );
    expect(await afterSuccess.json()).toEqual({ model: lastSuccessful });

    // 新会话不指定模型时沿用上次成功模型。
    runtime.enqueue(async () => ({ status: "completed", text: "回答二" }));
    const second = await sendMessage(app, { message: "问题二" });
    await second.text();
    expect(runtime.streamCalls.at(-1)!.request.model.reference).toBe(
      lastSuccessful,
    );

    // 失败轮次不更新“上次成功模型”。
    runtime.enqueue(async () => ({
      status: "failed",
      errorMessage: "模型失败",
    }));
    const failed = await sendMessage(app, {
      message: "失败",
      model: "google/gemini-2",
    });
    expect(parseSse(await failed.text()).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "failed",
    });
    const afterFailed = await app.request(
      "/api/agents/direct-model/chat/defaults",
      { headers: authHeaders() },
    );
    expect(await afterFailed.json()).toEqual({ model: lastSuccessful });

    // 取消轮次同样不更新“上次成功模型”。
    const streamsBeforeCancel = runtime.streamCalls.length;
    runtime.enqueue(
      async (request) =>
        await new Promise<DirectModelStreamResult>((resolve) => {
          request.signal.addEventListener(
            "abort",
            () => resolve({ status: "aborted", text: "" }),
            { once: true },
          );
        }),
    );
    const cancelled = await sendMessage(app, {
      message: "取消",
      sessionId,
      model: "google/gemini-cancel",
    });
    const cancelledText = cancelled.text();
    await waitFor(() => runtime.streamCalls.length === streamsBeforeCancel + 1);
    const cancel = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/cancel`,
      { method: "POST", headers: authHeaders() },
    );
    expect(cancel.status).toBe(200);
    expect(parseSse(await cancelledText).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "cancelled",
    });
    const afterCancelled = await app.request(
      "/api/agents/direct-model/chat/defaults",
      { headers: authHeaders() },
    );
    expect(await afterCancelled.json()).toEqual({ model: lastSuccessful });

    // 上次成功模型当前不可用时回退到系统默认模型。
    runtime.markUnavailable(lastSuccessful, "MODEL_CREDENTIALS_MISSING");
    const fallback = await app.request(
      "/api/agents/direct-model/chat/defaults",
      { headers: authHeaders() },
    );
    expect(await fallback.json()).toEqual({ model: DEFAULT_MODEL });

    // 两者都不可用时没有默认模型。
    runtime.markUnavailable(DEFAULT_MODEL, "MODEL_NOT_FOUND");
    const none = await app.request("/api/agents/direct-model/chat/defaults", {
      headers: authHeaders(),
    });
    expect(await none.json()).toEqual({});
  });

  it("旧会话保存的模型在刷新后恢复，切换持久化、失败不撤销、不可用禁用并由新模型恢复", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    runtime.enqueue(async () => ({ status: "completed", text: "回答零" }));
    const first = await sendMessage(app, { message: "问题零" });
    await first.text();
    const sessionId = await onlyDirectSessionId(ctx);

    const modelB = "openai/gpt-5.1";
    const update = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/model`,
      {
        method: "PUT",
        headers: authHeaders(true),
        body: JSON.stringify({ model: modelB }),
      },
    );
    expect(update.status).toBe(200);
    expect(await update.json()).toEqual({
      model: modelB,
      modelAvailable: true,
    });

    const historyAfterUpdate = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const historyUpdateBody = (await historyAfterUpdate.json()) as {
      items: Array<{ type: string }>;
      model?: string;
      modelAvailable?: boolean;
    };
    expect(historyUpdateBody.model).toBe(modelB);
    expect(historyUpdateBody.modelAvailable).toBe(true);
    expect(historyUpdateBody.items.map((item) => item.type)).toEqual([
      "user_message",
      "assistant_message",
    ]);

    // 新 app 实例（模拟刷新/重开）仍从会话文件恢复模型。
    const reopened = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });
    const reopenedHistory = await reopened.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    expect(await reopenedHistory.json()).toMatchObject({
      model: modelB,
      modelAvailable: true,
    });

    runtime.enqueue(async () => ({ status: "completed", text: "回答一" }));
    const next = await sendMessage(reopened, { message: "问题一", sessionId });
    await next.text();
    expect(runtime.streamCalls.at(-1)!.request.model.reference).toBe(modelB);

    // 携带新模型但调用失败，不撤销已持久化的模型选择。
    const modelC = "google/gemini-2";
    runtime.enqueue(async () => ({
      status: "failed",
      errorMessage: "临时失败",
    }));
    const failed = await sendMessage(reopened, {
      message: "失败",
      sessionId,
      model: modelC,
    });
    expect(parseSse(await failed.text()).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "failed",
    });
    const historyAfterFailed = await reopened.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    expect(await historyAfterFailed.json()).toMatchObject({
      model: modelC,
      modelAvailable: true,
    });

    runtime.enqueue(async () => ({ status: "completed", text: "回答二" }));
    const usesPersisted = await sendMessage(reopened, {
      message: "继续",
      sessionId,
    });
    await usesPersisted.text();
    expect(runtime.streamCalls.at(-1)!.request.model.reference).toBe(modelC);

    // 会话模型不可用时历史仍可读，但发送被拒绝且不调用模型。
    runtime.markUnavailable(modelC, "MODEL_CREDENTIALS_MISSING");
    const unavailableHistory = await reopened.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    expect(unavailableHistory.status).toBe(200);
    expect(await unavailableHistory.json()).toMatchObject({
      model: modelC,
      modelAvailable: false,
      items: expect.any(Array),
    });
    const streamsBeforeRejected = runtime.streamCalls.length;
    const rejected = await sendMessage(reopened, {
      message: "不可用",
      sessionId,
    });
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({
      error: { code: "MODEL_CREDENTIALS_MISSING" },
    });
    expect(runtime.streamCalls).toHaveLength(streamsBeforeRejected);

    // 选择并保存可用模型后恢复发送，继续同一会话。
    const modelD = "anthropic/claude-opus-5";
    const updateRecovery = await reopened.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/model`,
      {
        method: "PUT",
        headers: authHeaders(true),
        body: JSON.stringify({ model: modelD }),
      },
    );
    expect(updateRecovery.status).toBe(200);
    const recoveredHistory = await reopened.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    expect(await recoveredHistory.json()).toMatchObject({
      model: modelD,
      modelAvailable: true,
    });
    runtime.enqueue(async () => ({ status: "completed", text: "恢复回答" }));
    const recovered = await sendMessage(reopened, {
      message: "恢复",
      sessionId,
    });
    const recoveredEvents = parseSse(await recovered.text());
    expect(recoveredEvents[0]!.data).toMatchObject({
      type: "turn_start",
      sessionId,
      model: modelD,
    });
    expect(runtime.streamCalls.at(-1)!.request.model.reference).toBe(modelD);
  });

  it("会话模型更新校验模型存在、凭据与请求体，并保持原值", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    runtime.enqueue(async () => ({ status: "completed", text: "回答" }));
    await (await sendMessage(app, { message: "你好" })).text();
    const sessionId = await onlyDirectSessionId(ctx);
    const path = `/api/agents/direct-model/chat/sessions/${sessionId}/model`;

    const missing = await app.request(
      "/api/agents/direct-model/chat/sessions/agent-direct-model-missing/model",
      {
        method: "PUT",
        headers: authHeaders(true),
        body: JSON.stringify({ model: "openai/gpt-5.1" }),
      },
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "CHAT_SESSION_NOT_FOUND" },
    });

    const unknown = "openai/unknown";
    runtime.markUnavailable(unknown, "MODEL_NOT_FOUND");
    const unknownResponse = await app.request(path, {
      method: "PUT",
      headers: authHeaders(true),
      body: JSON.stringify({ model: unknown }),
    });
    expect(unknownResponse.status).toBe(400);
    expect(await unknownResponse.json()).toMatchObject({
      error: { code: "MODEL_NOT_FOUND" },
    });

    const missingCreds = "openai/no-creds";
    runtime.markUnavailable(missingCreds, "MODEL_CREDENTIALS_MISSING");
    const credsResponse = await app.request(path, {
      method: "PUT",
      headers: authHeaders(true),
      body: JSON.stringify({ model: missingCreds }),
    });
    expect(credsResponse.status).toBe(400);
    expect(await credsResponse.json()).toMatchObject({
      error: { code: "MODEL_CREDENTIALS_MISSING" },
    });

    const malformed = await app.request(path, {
      method: "PUT",
      headers: authHeaders(true),
      body: JSON.stringify({ model: "bad-model" }),
    });
    expect(malformed.status).toBe(400);
    expect(await malformed.json()).toMatchObject({
      error: { code: "INVALID_MODEL" },
    });

    const unknownField = await app.request(path, {
      method: "PUT",
      headers: authHeaders(true),
      body: JSON.stringify({ model: "openai/gpt-5.1", extra: true }),
    });
    expect(unknownField.status).toBe(400);
    expect(await unknownField.json()).toMatchObject({
      error: { code: "INVALID_REQUEST_BODY" },
    });

    const nonString = await app.request(path, {
      method: "PUT",
      headers: authHeaders(true),
      body: JSON.stringify({ model: 123 }),
    });
    expect(nonString.status).toBe(400);
    expect(await nonString.json()).toMatchObject({
      error: { code: "INVALID_REQUEST_BODY" },
    });

    const history = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    expect(await history.json()).toMatchObject({
      model: DEFAULT_MODEL,
      modelAvailable: true,
    });
  });

  it("无可用默认模型时拒绝新会话发送且不创建会话，但显式模型可用", async () => {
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

    const defaults = await app.request("/api/agents/direct-model/chat/defaults", {
      headers: authHeaders(),
    });
    expect(await defaults.json()).toEqual({});

    const rejected = await sendMessage(app, { message: "没有模型" });
    expect(rejected.status).toBe(400);
    expect(await rejected.json()).toMatchObject({
      error: { code: "DIRECT_MODEL_NOT_CONFIGURED" },
    });
    expect(runtime.streamCalls).toEqual([]);
    expect(await readdir(ctx.root)).toEqual(["empty-pi-agent"]);

    const explicitModel = "openai/gpt-5.1";
    runtime.enqueue(async () => ({ status: "completed", text: "显式模型回答" }));
    const explicit = await sendMessage(app, {
      message: "使用显式模型",
      model: explicitModel,
    });
    expect(explicit.status).toBe(200);
    expect(parseSse(await explicit.text()).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "completed",
    });
    const sessionId = await onlyDirectSessionId(ctx);
    const history = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    expect(await history.json()).toMatchObject({
      model: explicitModel,
      modelAvailable: true,
    });
  });

  it("直连请求体严格校验纯文本字段，普通 Agent 继续拒绝 model", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const unknownField = await sendMessage(app, {
      message: "你好",
      extra: true,
    });
    expect(unknownField.status).toBe(400);
    expect(await unknownField.json()).toMatchObject({
      error: { code: "INVALID_REQUEST_BODY" },
    });

    const nonStringModel = await sendMessage(app, {
      message: "你好",
      model: 123,
    });
    expect(nonStringModel.status).toBe(400);
    expect(await nonStringModel.json()).toMatchObject({
      error: { code: "INVALID_REQUEST_BODY" },
    });

    for (const invalid of [
      { message: "你好", image: "data:image/png;base64,AAAA" },
      { message: "你好", images: [{ url: "https://example.test/a.png" }] },
      { message: "你好", attachments: [{ name: "a.txt" }] },
      { message: "你好", attachmentIds: ["a1"] },
      { message: "你好", fileRef: "notes.md" },
      { message: "你好", files: [{ path: "notes.md" }] },
      { message: { type: "text", text: "你好" } },
      { message: ["你好"] },
      { message: null },
    ]) {
      const rejected = await sendMessage(app, invalid);
      expect(rejected.status).toBe(400);
      expect(await rejected.json()).toMatchObject({
        error: { code: "INVALID_REQUEST_BODY" },
      });
    }
    expect(runtime.resolveCalls).toEqual([]);
    expect(runtime.streamCalls).toEqual([]);
    await expect(access(join(ctx.root, "direct-model"))).rejects.toThrow();

    const normal = await app.request("/api/agents/writer/chat/messages", {
      method: "POST",
      headers: authHeaders(true),
      body: JSON.stringify({ message: "你好", model: DEFAULT_MODEL }),
    });
    expect(normal.status).toBe(400);
    expect(await normal.json()).toMatchObject({
      error: { code: "INVALID_REQUEST_BODY" },
    });
    expect(runtime.resolveCalls).toEqual([]);
    expect(runtime.streamCalls).toEqual([]);

    const model = "openai/gpt-5.1";
    runtime.enqueue(async () => ({ status: "completed", text: "回答" }));
    const created = await sendMessage(app, { message: "新会话", model });
    expect(created.status).toBe(200);
    await created.text();
    const sessionId = await onlyDirectSessionId(ctx);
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
    expect(lines).toContainEqual(
      expect.objectContaining({
        type: "custom",
        customType: "lime.direct.model",
        data: { model },
      }),
    );
  });

  it("失败、取消、异常轮次持久化展示并在重启后仍排除于上下文，完整轮次继续生效", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    runtime.enqueue(
      async (_request, onDelta) => {
        onDelta("回答一");
        return { status: "completed", text: "回答一" };
      },
      async (_request, onDelta) => {
        onDelta("失败部分");
        return {
          status: "failed",
          text: "失败部分",
          errorMessage: "模型暂时不可用",
          errorCode: "MODEL_ERROR",
        };
      },
      async (request, onDelta) => {
        onDelta("取消部分");
        return await new Promise<DirectModelStreamResult>((resolve) => {
          request.signal.addEventListener(
            "abort",
            () => resolve({ status: "aborted", text: "取消部分" }),
            { once: true },
          );
        });
      },
      async (_request, onDelta) => {
        onDelta("异常部分");
        throw new Error("连接中断");
      },
      async (_request, onDelta) => {
        onDelta("回答五");
        return { status: "completed", text: "回答五" };
      },
    );
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const first = await sendMessage(app, { message: "问题一" });
    const firstEvents = parseSse(await first.text());
    const firstStart = firstEvents.find(
      (entry) => entry.event === "turn_start",
    );
    if (firstStart?.data.type !== "turn_start") throw new Error("无会话");
    const sessionId = firstStart.data.sessionId;

    const failed = await sendMessage(app, {
      message: "问题二",
      sessionId,
    });
    const failedEvents = parseSse(await failed.text());
    expect(failedEvents.map((entry) => entry.event)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "item_end",
      "error",
      "turn_end",
    ]);
    expect(failedEvents.at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "failed",
    });
    expect(
      failedEvents.find((entry) => entry.event === "error")!.data,
    ).toMatchObject({
      type: "error",
      item: { message: "模型暂时不可用", code: "MODEL_ERROR" },
    });

    const cancelledResponse = await sendMessage(app, {
      message: "问题三",
      sessionId,
    });
    await waitFor(() => runtime.streamCalls.length === 3);
    const cancelResponse = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/cancel`,
      { method: "POST", headers: authHeaders() },
    );
    expect(cancelResponse.status).toBe(200);
    const cancelledEvents = parseSse(await cancelledResponse.text());
    expect(cancelledEvents.map((entry) => entry.event)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "item_end",
      "error",
      "turn_end",
    ]);
    expect(cancelledEvents.at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "cancelled",
    });
    expect(
      cancelledEvents.find((entry) => entry.event === "error")!.data,
    ).toMatchObject({
      type: "error",
      item: { message: "回合已取消。", code: "CHAT_TURN_CANCELLED" },
    });

    const thrown = await sendMessage(app, {
      message: "问题四",
      sessionId,
    });
    const thrownEvents = parseSse(await thrown.text());
    expect(thrownEvents.map((entry) => entry.event)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "item_end",
      "error",
      "turn_end",
    ]);
    expect(thrownEvents.at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "failed",
    });
    expect(
      thrownEvents.find((entry) => entry.event === "error")!.data,
    ).toMatchObject({
      type: "error",
      item: { message: "连接中断", code: "MODEL_ERROR" },
    });

    const fifth = await sendMessage(app, {
      message: "问题五",
      sessionId,
    });
    expect(fifth.status).toBe(200);
    expect(parseSse(await fifth.text()).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "completed",
    });

    for (const events of [failedEvents, cancelledEvents, thrownEvents]) {
      const itemTypes = events
        .filter((entry) => entry.event === "item_start")
        .map((entry) =>
          entry.data.type === "item_start" ? entry.data.item.type : "",
        );
      expect(itemTypes).toEqual(["assistant_message"]);
    }
    expect(runtime.streamCalls[4]!.request.messages).toEqual([
      { role: "user", content: "问题一" },
      { role: "assistant", content: "回答一" },
      { role: "user", content: "问题五" },
    ]);
    const fifthContext = JSON.stringify(
      runtime.streamCalls[4]!.request.messages,
    );
    expect(fifthContext).not.toContain("失败部分");
    expect(fifthContext).not.toContain("取消部分");
    expect(fifthContext).not.toContain("异常部分");
    expect(fifthContext).not.toContain(DEFAULT_MODEL);

    const history = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const historyBody = (await history.json()) as {
      items: Array<{ type: string; text?: string; message?: string; code?: string }>;
      running: boolean;
    };
    expect(historyBody.running).toBe(false);
    expect(historyBody.items.map((item) => item.type)).toEqual([
      "user_message",
      "assistant_message",
      "user_message",
      "assistant_message",
      "error",
      "user_message",
      "assistant_message",
      "error",
      "user_message",
      "assistant_message",
      "error",
      "user_message",
      "assistant_message",
    ]);
    expect(
      historyBody.items
        .filter((item) => item.type === "assistant_message")
        .map((item) => item.text),
    ).toEqual([
      "回答一",
      "失败部分",
      "取消部分",
      "异常部分",
      "回答五",
    ]);
    expect(
      historyBody.items
        .filter((item) => item.type === "error")
        .map((item) => [item.message, item.code]),
    ).toEqual([
      ["模型暂时不可用", "MODEL_ERROR"],
      ["回合已取消。", "CHAT_TURN_CANCELLED"],
      ["连接中断", "MODEL_ERROR"],
    ]);

    // 服务重启后仅凭持久化文件仍保持相同历史与上下文过滤。
    const restartedRuntime = new FakeDirectRuntime();
    restartedRuntime.enqueue(async (_request, onDelta) => {
      onDelta("回答六");
      return { status: "completed", text: "回答六" };
    });
    const restarted = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: restartedRuntime,
    });
    const restartedHistory = await restarted.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const restartedHistoryBody = (await restartedHistory.json()) as {
      items: Array<{ type: string; text?: string; message?: string }>;
    };
    expect(restartedHistoryBody.items.map((item) => item.type)).toEqual(
      historyBody.items.map((item) => item.type),
    );
    expect(
      restartedHistoryBody.items
        .filter((item) => item.type === "assistant_message")
        .map((item) => item.text),
    ).toEqual([
      "回答一",
      "失败部分",
      "取消部分",
      "异常部分",
      "回答五",
    ]);

    const sixth = await sendMessage(restarted, {
      message: "问题六",
      sessionId,
    });
    expect(sixth.status).toBe(200);
    expect(parseSse(await sixth.text()).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "completed",
    });
    expect(restartedRuntime.streamCalls[0]!.request.messages).toEqual([
      { role: "user", content: "问题一" },
      { role: "assistant", content: "回答一" },
      { role: "user", content: "问题五" },
      { role: "assistant", content: "回答五" },
      { role: "user", content: "问题六" },
    ]);
  });

  it("运行中可查询状态、重命名与恢复默认名称且不中断当前轮次", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    let release!: () => void;
    let released = false;
    runtime.enqueue(async (_request, onDelta) => {
      onDelta("部分");
      await new Promise<void>((resolve) => {
        release = () => {
          released = true;
          resolve();
        };
      });
      onDelta("完成");
      return { status: "completed", text: "部分完成" };
    });
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const response = await sendMessage(app, {
      message: "运行中的第一条消息",
    });
    expect(response.status).toBe(200);
    await waitFor(() => runtime.streamCalls.length === 1 && release !== undefined);
    const sessionId = await onlyDirectSessionId(ctx);

    const runningHistory = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    expect(await runningHistory.json()).toMatchObject({ running: true });
    const runningSessions = await app.request(
      "/api/agents/direct-model/chat/sessions",
      { headers: authHeaders() },
    );
    expect(await runningSessions.json()).toMatchObject({
      sessions: [
        {
          id: sessionId,
          running: true,
          name: "运行中的第一条消息",
          nameSource: "default",
        },
      ],
    });

    const rename = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}`,
      {
        method: "PATCH",
        headers: authHeaders(true),
        body: JSON.stringify({ name: "运行中改名" }),
      },
    );
    expect(rename.status).toBe(200);
    expect(await rename.json()).toMatchObject({
      session: {
        id: sessionId,
        name: "运行中改名",
        nameSource: "custom",
        running: true,
      },
    });
    expect(released).toBe(false);
    expect(runtime.streamCalls[0]!.request.signal.aborted).toBe(false);

    const restore = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}`,
      {
        method: "PATCH",
        headers: authHeaders(true),
        body: JSON.stringify({ name: null }),
      },
    );
    expect(restore.status).toBe(200);
    expect(await restore.json()).toMatchObject({
      session: {
        id: sessionId,
        name: "运行中的第一条消息",
        nameSource: "default",
        running: true,
      },
    });
    expect(released).toBe(false);
    expect(runtime.streamCalls[0]!.request.signal.aborted).toBe(false);

    release();
    const events = parseSse(await response.text());
    expect(events.at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "completed",
    });
    expect(q(events)).toBe("部分完成");

    const finalHistory = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const finalHistoryBody = (await finalHistory.json()) as {
      items: Array<{ type: string; text?: string }>;
      running: boolean;
    };
    expect(finalHistoryBody.running).toBe(false);
    expect(finalHistoryBody.items.map((item) => item.type)).toEqual([
      "user_message",
      "assistant_message",
    ]);
    expect(finalHistoryBody.items[1]!.text).toBe("部分完成");

    const finalSessions = await app.request(
      "/api/agents/direct-model/chat/sessions",
      { headers: authHeaders() },
    );
    expect(await finalSessions.json()).toMatchObject({
      sessions: [
        {
          id: sessionId,
          running: false,
          name: "运行中的第一条消息",
          nameSource: "default",
        },
      ],
    });
  });

  it("切换模型不修改历史，下一轮将此前完整轮次发送给新模型且不携带模型元信息", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    runtime.enqueue(
      async (_request, onDelta) => {
        onDelta("回答一");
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
    const firstEvents = parseSse(await first.text());
    const firstStart = firstEvents.find(
      (entry) => entry.event === "turn_start",
    );
    if (firstStart?.data.type !== "turn_start") throw new Error("无会话");
    const sessionId = firstStart.data.sessionId;

    const historyBefore = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const beforeItems = (
      (await historyBefore.json()) as { items: unknown[] }
    ).items;

    const modelB = "openai/gpt-5.1";
    const update = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/model`,
      {
        method: "PUT",
        headers: authHeaders(true),
        body: JSON.stringify({ model: modelB }),
      },
    );
    expect(update.status).toBe(200);
    expect(await update.json()).toEqual({
      model: modelB,
      modelAvailable: true,
    });

    const historyAfter = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const afterBody = (await historyAfter.json()) as {
      items: unknown[];
      model?: string;
      modelAvailable?: boolean;
    };
    expect(afterBody.items).toEqual(beforeItems);
    expect(afterBody.model).toBe(modelB);
    expect(afterBody.modelAvailable).toBe(true);

    const second = await sendMessage(app, {
      message: "问题二",
      sessionId,
    });
    expect(second.status).toBe(200);
    expect(parseSse(await second.text()).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "completed",
    });
    expect(runtime.streamCalls[1]!.request.model.reference).toBe(modelB);
    expect(runtime.streamCalls[1]!.request.messages).toEqual([
      { role: "user", content: "问题一" },
      { role: "assistant", content: "回答一" },
      { role: "user", content: "问题二" },
    ]);
    const serializedContext = JSON.stringify(
      runtime.streamCalls[1]!.request.messages,
    );
    expect(serializedContext).not.toContain(DEFAULT_MODEL);
    expect(serializedContext).not.toContain(modelB);
    expect(serializedContext).not.toContain("lime.direct.model");
  });

  it("模型流中的 thinking 与工具调用被抑制，不进入 SSE、历史、持久化或后续上下文", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const capturedContexts: Array<Record<string, unknown>> = [];
    const capturedStreamOptions: Array<Record<string, unknown>> = [];
    const streamEvents: unknown[][] = [
      [
        { type: "start", partial: { role: "assistant", content: [] } },
        {
          type: "thinking_start",
          contentIndex: 0,
          partial: { role: "assistant", content: [] },
        },
        {
          type: "thinking_delta",
          contentIndex: 0,
          delta: "隐藏推理一",
          partial: { role: "assistant", content: [] },
        },
        {
          type: "thinking_end",
          contentIndex: 0,
          content: "隐藏推理一",
          partial: { role: "assistant", content: [] },
        },
        {
          type: "toolcall_start",
          contentIndex: 1,
          partial: { role: "assistant", content: [] },
        },
        {
          type: "toolcall_delta",
          contentIndex: 1,
          delta: '{"path":"secret"}',
          partial: { role: "assistant", content: [] },
        },
        {
          type: "toolcall_end",
          contentIndex: 1,
          toolCall: { id: "t1", name: "read", arguments: {} },
          partial: { role: "assistant", content: [] },
        },
        {
          type: "text_start",
          contentIndex: 2,
          partial: { role: "assistant", content: [] },
        },
        {
          type: "text_delta",
          contentIndex: 2,
          delta: "可见",
          partial: { role: "assistant", content: [] },
        },
        {
          type: "text_delta",
          contentIndex: 2,
          delta: "回答",
          partial: { role: "assistant", content: [] },
        },
        {
          type: "text_end",
          contentIndex: 2,
          content: "可见回答",
          partial: { role: "assistant", content: [] },
        },
        {
          type: "done",
          reason: "stop",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "隐藏推理一" },
              { type: "toolCall", id: "t1", name: "read", arguments: {} },
              { type: "text", text: "可见回答" },
            ],
          },
        },
      ],
      [
        { type: "start", partial: { role: "assistant", content: [] } },
        {
          type: "thinking_delta",
          contentIndex: 0,
          delta: "隐藏推理二",
          partial: { role: "assistant", content: [] },
        },
        {
          type: "done",
          reason: "stop",
          message: {
            role: "assistant",
            content: [
              { type: "thinking", thinking: "隐藏推理二" },
              { type: "text", text: "仅最终文本" },
            ],
          },
        },
      ],
    ];
    const fakeModel = {
      id: "claude-sonnet-5",
      provider: "anthropic",
      api: "anthropic-messages",
    };
    const fakeSdk = {
      ModelRuntime: {
        create: async () => ({
          getModel: (provider: string, modelId: string) =>
            provider === "anthropic" && modelId === "claude-sonnet-5"
              ? fakeModel
              : undefined,
          getAuth: async () => ({ apiKey: "test" }),
          streamSimple: (
            _model: unknown,
            context: Record<string, unknown>,
            options: Record<string, unknown>,
          ) => {
            capturedContexts.push(context);
            capturedStreamOptions.push(options);
            const events = streamEvents.shift() ?? [];
            return (async function* () {
              for (const event of events) yield event;
            })();
          },
        }),
      },
    } as unknown as PiSdkModule;
    const runtime = new PiDirectModelRuntime({
      loadSdk: async () => fakeSdk,
    });
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const first = await sendMessage(app, { message: "首轮问题" });
    const firstRaw = await first.text();
    const firstEvents = parseSse(firstRaw);
    const firstStart = firstEvents.find(
      (entry) => entry.event === "turn_start",
    );
    if (firstStart?.data.type !== "turn_start") throw new Error("无会话");
    const sessionId = firstStart.data.sessionId;

    expect(firstRaw).not.toContain("隐藏推理一");
    expect(firstRaw).not.toContain("tool_call");
    expect(firstRaw).not.toContain("secret");
    expect(firstEvents.map((entry) => entry.event)).toEqual([
      "turn_start",
      "item_start",
      "item_delta",
      "item_delta",
      "item_end",
      "turn_end",
    ]);
    expect(
      firstEvents
        .filter((entry) => entry.event === "item_start")
        .map((entry) =>
          entry.data.type === "item_start" ? entry.data.item.type : "",
        ),
    ).toEqual(["assistant_message"]);
    expect(q(firstEvents)).toBe("可见回答");

    const historyAfterFirst = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const historyFirstBody = (await historyAfterFirst.json()) as {
      items: Array<{ type: string; text?: string }>;
    };
    expect(historyFirstBody.items.map((item) => item.type)).toEqual([
      "user_message",
      "assistant_message",
    ]);
    expect(historyFirstBody.items[1]!.text).toBe("可见回答");

    const sessionPath = join(
      ctx.root,
      "direct-model",
      "sessions",
      `${sessionId}.jsonl`,
    );
    const persisted = await readFile(sessionPath, "utf8");
    expect(persisted).not.toContain("隐藏推理");
    expect(persisted).not.toContain("toolCall");
    expect(persisted).not.toContain("secret");

    const second = await sendMessage(app, {
      message: "第二轮问题",
      sessionId,
    });
    const secondRaw = await second.text();
    const secondEvents = parseSse(secondRaw);
    expect(secondRaw).not.toContain("隐藏推理二");
    expect(q(secondEvents)).toBe("仅最终文本");

    expect(capturedContexts).toHaveLength(2);
    expect(capturedStreamOptions).toHaveLength(2);
    expect(capturedStreamOptions[0]!.sessionId).toBe(sessionId);
    expect(capturedStreamOptions[1]!.sessionId).toBe(sessionId);
    const secondContext = capturedContexts[1]!;
    expect(Object.keys(secondContext)).toEqual(["messages"]);
    const contextMessages = secondContext.messages as Array<
      Record<string, unknown>
    >;
    expect(contextMessages.map((message) => message.role)).toEqual([
      "user",
      "assistant",
      "user",
    ]);
    expect(contextMessages[0]).toMatchObject({
      role: "user",
      content: "首轮问题",
    });
    expect(contextMessages[1]).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "可见回答" }],
    });
    expect(contextMessages[2]).toMatchObject({
      role: "user",
      content: "第二轮问题",
    });
    expect(JSON.stringify(secondContext)).not.toContain("隐藏推理");
    expect(JSON.stringify(secondContext)).not.toContain("toolCall");
  });

  it("模型完成但未返回助手文本时按非完整轮次处理并排除于后续上下文", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    runtime.enqueue(
      async () => ({ status: "completed", text: "" }),
      async () => ({ status: "completed", text: "正常回答" }),
    );
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const first = await sendMessage(app, { message: "空回复问题" });
    const firstEvents = parseSse(await first.text());
    expect(firstEvents.at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "failed",
    });
    expect(
      firstEvents
        .filter((entry) => entry.data.type === "error")
        .map((entry) =>
          entry.data.type === "error"
            ? { message: entry.data.item.message, code: entry.data.item.code }
            : undefined,
        ),
    ).toEqual([
      { message: "模型未返回助手回复。", code: "MODEL_EMPTY_RESPONSE" },
    ]);

    const sessionId = await onlyDirectSessionId(ctx);
    const history = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const historyBody = (await history.json()) as {
      items: Array<{ type: string; message?: string; code?: string }>;
    };
    expect(historyBody.items.map((item) => item.type)).toEqual([
      "user_message",
      "error",
    ]);
    expect(historyBody.items[1]).toMatchObject({
      message: "模型未返回助手回复。",
      code: "MODEL_EMPTY_RESPONSE",
    });

    const second = await sendMessage(app, {
      message: "下一轮问题",
      sessionId,
    });
    expect(parseSse(await second.text()).at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "completed",
    });
    expect(runtime.streamCalls[1]!.request.messages).toEqual([
      { role: "user", content: "下一轮问题" },
    ]);
  });

  it("模型供应商侧中止错误不会被当作用户取消", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const fakeModel = {
      id: "claude-sonnet-5",
      provider: "anthropic",
      api: "anthropic-messages",
    };
    const fakeSdk = {
      ModelRuntime: {
        create: async () => ({
          getModel: (provider: string, modelId: string) =>
            provider === "anthropic" && modelId === "claude-sonnet-5"
              ? fakeModel
              : undefined,
          getAuth: async () => ({ apiKey: "test" }),
          streamSimple: () =>
            (async function* () {
              yield {
                type: "error",
                reason: "aborted",
                error: { errorMessage: "上游调用超时中止" },
              };
            })(),
        }),
      },
    } as unknown as PiSdkModule;
    const runtime = new PiDirectModelRuntime({
      loadSdk: async () => fakeSdk,
    });
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const response = await sendMessage(app, { message: "触发中止错误" });
    const events = parseSse(await response.text());
    expect(events.at(-1)!.data).toMatchObject({
      type: "turn_end",
      status: "failed",
    });
    const errorEvents = events.filter(
      (entry) => entry.data.type === "error",
    );
    expect(errorEvents).toHaveLength(1);
    expect(errorEvents[0]!.data).toMatchObject({
      type: "error",
      item: {
        message: "上游调用超时中止",
        code: "MODEL_ERROR",
      },
    });

    const sessionId = await onlyDirectSessionId(ctx);
    const history = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    const historyBody = (await history.json()) as {
      items: Array<{ type: string; message?: string; code?: string }>;
    };
    expect(historyBody.items.map((item) => item.type)).toEqual([
      "user_message",
      "error",
    ]);
    expect(historyBody.items[1]).toMatchObject({
      message: "上游调用超时中止",
      code: "MODEL_ERROR",
    });
  });

  it("直连会话不创建或依赖 workspace，workspace 文件与预览接口拒绝直连模型", async () => {
    const ctx = await tempContext();
    const env = await setupEnv(ctx);
    const runtime = new FakeDirectRuntime();
    runtime.enqueue(async (_request, onDelta) => {
      onDelta("回答");
      return { status: "completed", text: "回答" };
    });
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env,
      directModelRuntime: runtime,
    });

    const response = await sendMessage(app, { message: "你好" });
    expect(response.status).toBe(200);
    await response.text();
    const sessionId = await onlyDirectSessionId(ctx);

    for (const path of [
      "/api/agents/direct-model/workspace/tree",
      "/api/agents/direct-model/workspace/file?path=agent.json",
    ]) {
      const rejected = await app.request(path, { headers: authHeaders() });
      expect(rejected.status).toBe(403);
      expect(await rejected.json()).toMatchObject({
        error: { code: "BUILTIN_AGENT_NO_CONFIG" },
      });
    }
    const previewTicket = await app.request(
      "/api/agents/direct-model/workspace/preview-ticket",
      { method: "POST", headers: authHeaders() },
    );
    expect(previewTicket.status).toBe(403);
    expect(await previewTicket.json()).toMatchObject({
      error: { code: "BUILTIN_AGENT_NO_CONFIG" },
    });

    await expect(access(join(ctx.root, "agents"))).rejects.toThrow();
    const directEntries = await readdir(join(ctx.root, "direct-model"));
    expect(directEntries).not.toContain("workspace");
    const sessionEntries = await readdir(
      join(ctx.root, "direct-model", "sessions"),
    );
    expect(sessionEntries).toEqual([`${sessionId}.jsonl`]);
    const history = await app.request(
      `/api/agents/direct-model/chat/sessions/${sessionId}/messages`,
      { headers: authHeaders() },
    );
    expect(history.status).toBe(200);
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
