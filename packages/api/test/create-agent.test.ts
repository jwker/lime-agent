import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import {
  AGENT_KINDS,
  AGENT_RUNTIME_KINDS,
  BUILTIN_TOOLS,
  DEFAULT_TOOLS,
  PROMPT_MODES,
  THINKING_LEVELS,
  createAgent,
  type CoreContext,
} from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "create-agent-test-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-create-"));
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

function postAgent(
  app: ReturnType<typeof createApiApp>,
  body: unknown,
): Promise<Response> {
  return Promise.resolve(
    app.request("/api/agents", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    }),
  );
}

describe("GET /api/meta", () => {
  it("返回核心层选项和默认模型", async () => {
    const ctx = await tempContext();
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env: { LIME_DEFAULT_MODEL: "anthropic/claude-sonnet-5" },
    });
    const response = await app.request("/api/meta", { headers: headers() });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      thinkingLevels: [...THINKING_LEVELS],
      defaultTools: [...DEFAULT_TOOLS],
      builtinTools: [...BUILTIN_TOOLS],
      kinds: [...AGENT_KINDS],
      runtimes: [...AGENT_RUNTIME_KINDS],
      promptModes: [...PROMPT_MODES],
      defaultModel: "anthropic/claude-sonnet-5",
    });
  });

  it("没有默认模型时省略 defaultModel 字段", async () => {
    const ctx = await tempContext();
    const app = createApiApp({
      ctx,
      token: TOKEN,
      env: { PI_CODING_AGENT_DIR: join(ctx.root, "missing-pi") },
    });
    const response = await app.request("/api/meta", { headers: headers() });

    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty("defaultModel");
    expect(body.thinkingLevels).toEqual([...THINKING_LEVELS]);
  });

  it("GET /api/meta 需要令牌", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/meta");

    expect(response.status).toBe(401);
  });
});

describe("POST /api/agents", () => {
  it("创建 Agent 并返回 201 详情，写入配置和同步设置", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await postAgent(app, {
      id: "demo",
      name: "演示 Agent",
      description: "演示描述",
      model: "anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read", "custom_tool"],
      prompt: "你是演示助手。",
      promptMode: "replace",
      kind: "tool",
      runtime: "pi-sdk",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      outputSchema: { type: "object" },
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      agent: {
        config: Record<string, unknown>;
        unknownFields: Record<string, unknown>;
        warnings: string[];
      };
    };
    expect(Object.keys(body.agent).sort()).toEqual([
      "config",
      "unknownFields",
      "warnings",
    ]);
    expect(body.agent.config).toMatchObject({
      id: "demo",
      name: "演示 Agent",
      description: "演示描述",
      model: "anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read", "custom_tool"],
      prompt: "你是演示助手。",
      promptMode: "replace",
      extensions: [],
      skills: [],
      kind: "tool",
      runtime: "pi-sdk",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      outputSchema: { type: "object" },
    });
    expect(body.agent.unknownFields).toEqual({});
    expect(body.agent.warnings).toEqual([
      expect.stringContaining("custom_tool"),
    ]);
    expect(JSON.stringify(body)).not.toContain(ctx.root);

    const agentPath = join(ctx.root, "agents", "demo");
    const saved = JSON.parse(
      await readFile(join(agentPath, "agent.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(saved).toMatchObject({
      id: "demo",
      name: "演示 Agent",
      model: "anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read", "custom_tool"],
      prompt: "你是演示助手。",
      promptMode: "replace",
      kind: "tool",
      runtime: "pi-sdk",
    });

    const settings = JSON.parse(
      await readFile(
        join(agentPath, "workspace", ".pi", "settings.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(settings).toMatchObject({
      defaultProvider: "anthropic",
      defaultModel: "claude-sonnet-5",
      defaultThinkingLevel: "high",
      defaultTools: ["read", "custom_tool"],
      extensions: [],
      skills: [],
      sessionDir: "../sessions",
    });
    expect(
      await readFile(join(agentPath, "workspace", ".pi", "SYSTEM.md"), "utf8"),
    ).toBe("你是演示助手。\n");
  });

  it("只提供必填字段时使用核心层默认值", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await postAgent(app, {
      id: "minimal",
      model: "openai/gpt-5.1",
      prompt: "最小配置。",
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      agent: { config: Record<string, unknown>; warnings: string[] };
    };
    expect(body.agent.config).toMatchObject({
      id: "minimal",
      name: "minimal",
      description: "",
      model: "openai/gpt-5.1",
      thinking: "medium",
      tools: [...DEFAULT_TOOLS],
      prompt: "最小配置。",
      promptMode: "append",
      extensions: [],
      skills: [],
      kind: "conversational",
      runtime: "pi-cli",
    });
    expect(body.agent.config).not.toHaveProperty("inputSchema");
    expect(body.agent.config).not.toHaveProperty("outputSchema");
    expect(body.agent.warnings).toEqual([]);
  });

  it("缺少必填字段时返回 400 并指出字段名", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const cases: Array<{ body: Record<string, unknown>; field: string }> = [
      { body: { model: "anthropic/claude-sonnet-5", prompt: "x" }, field: "id" },
      { body: { id: "demo", prompt: "x" }, field: "model" },
      { body: { id: "demo", model: "anthropic/claude-sonnet-5" }, field: "prompt" },
    ];

    for (const { body, field } of cases) {
      const response = await postAgent(app, body);
      expect(response.status).toBe(400);
      const payload = (await response.json()) as {
        error: { code: string; message: string };
      };
      expect(payload.error.code).toBe("INVALID_REQUEST_BODY");
      expect(payload.error.message).toContain(field);
    }
    expect(await readdir(join(ctx.root, "agents")).catch(() => [])).toEqual([]);
  });

  it("字段类型非法时返回 400 并指出字段名", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const base = {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
    };
    const cases: Array<{ extra: Record<string, unknown>; field: string }> = [
      { extra: { id: 1 }, field: "id" },
      { extra: { model: 2 }, field: "model" },
      { extra: { prompt: ["x"] }, field: "prompt" },
      { extra: { name: 3 }, field: "name" },
      { extra: { description: {} }, field: "description" },
      { extra: { thinking: 4 }, field: "thinking" },
      { extra: { tools: "read" }, field: "tools" },
      { extra: { tools: ["read", 5] }, field: "tools" },
      { extra: { promptMode: true }, field: "promptMode" },
      { extra: { extensions: "extensions/a" }, field: "extensions" },
      { extra: { extensions: [1] }, field: "extensions" },
      { extra: { skills: {} }, field: "skills" },
      { extra: { kind: [] }, field: "kind" },
      { extra: { runtime: null }, field: "runtime" },
      { extra: { inputSchema: [] }, field: "inputSchema" },
      { extra: { inputSchema: null }, field: "inputSchema" },
      { extra: { outputSchema: "object" }, field: "outputSchema" },
    ];

    for (const { extra, field } of cases) {
      const response = await postAgent(app, { ...base, ...extra });
      expect(response.status).toBe(400);
      const payload = (await response.json()) as {
        error: { code: string; message: string };
      };
      expect(payload.error.code).toBe("INVALID_REQUEST_BODY");
      expect(payload.error.message).toContain(field);
    }
    expect(await readdir(join(ctx.root, "agents")).catch(() => [])).toEqual([]);
  });

  it("拒绝未知字段且不创建 Agent", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await postAgent(app, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
      memory: { enabled: true },
      unknownFields: { foo: "bar" },
    });

    expect(response.status).toBe(400);
    const payload = (await response.json()) as {
      error: { code: string; message: string };
    };
    expect(payload.error.code).toBe("INVALID_REQUEST_BODY");
    expect(payload.error.message).toMatch(/memory|unknownFields/);
    expect(await readdir(join(ctx.root, "agents")).catch(() => [])).toEqual([]);
  });

  it("拒绝非法 JSON、非对象请求体和过大请求体", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });

    const invalidJson = await app.request("/api/agents", {
      method: "POST",
      headers: headers(),
      body: "{ invalid",
    });
    expect(invalidJson.status).toBe(400);
    expect(await invalidJson.json()).toMatchObject({
      error: { code: "INVALID_REQUEST_BODY" },
    });

    const arrayBody = await app.request("/api/agents", {
      method: "POST",
      headers: headers(),
      body: "[]",
    });
    expect(arrayBody.status).toBe(400);
    expect(await arrayBody.json()).toMatchObject({
      error: { code: "INVALID_REQUEST_BODY" },
    });

    const huge = await postAgent(app, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "x".repeat(1_048_576),
    });
    expect(huge.status).toBe(413);
    expect(await huge.json()).toMatchObject({
      error: { code: "BODY_TOO_LARGE" },
    });
  });

  it("id 冲突返回 409", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      name: "原有 Agent",
      model: "anthropic/claude-sonnet-5",
      prompt: "原有提示词。",
    });
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await postAgent(app, {
      id: "demo",
      name: "新的 Agent",
      model: "openai/gpt-5.1",
      prompt: "新的提示词。",
    });

    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({
      error: { code: "AGENT_EXISTS" },
    });
  });

  it("非法 id 和值约束错误按约定返回 400", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });

    const invalidId = await postAgent(app, {
      id: "Bad_ID",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
    });
    expect(invalidId.status).toBe(400);
    expect(await invalidId.json()).toMatchObject({
      error: { code: "INVALID_AGENT_ID" },
    });

    const invalidModel = await postAgent(app, {
      id: "demo",
      model: "not-a-model",
      prompt: "提示词",
    });
    expect(invalidModel.status).toBe(400);
    expect(await invalidModel.json()).toMatchObject({
      error: { code: "INVALID_MODEL" },
    });

    const invalidThinking = await postAgent(app, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
      thinking: "extreme",
    });
    expect(invalidThinking.status).toBe(400);
    expect(await invalidThinking.json()).toMatchObject({
      error: { code: "INVALID_AGENT_CONFIG" },
    });
  });

  it("新建时非空扩展路径由核心层拒绝且不留下半成品", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await postAgent(app, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
      extensions: ["extensions/a.ts"],
    });

    expect(response.status).toBe(400);
    const payload = (await response.json()) as {
      error: { code: string; hint?: string };
    };
    expect(payload.error.code).toBe("RESOURCE_NOT_FOUND");
    expect(payload.error.hint).toContain("新建 Agent");

    const entries = await readdir(join(ctx.root, "agents")).catch(() => []);
    expect(entries).toEqual([]);
  });

  it("错误响应不暴露数据根目录绝对路径", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await postAgent(app, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
      extensions: ["extensions/a.ts"],
    });

    expect(response.status).toBe(400);
    const text = await response.text();
    expect(text).not.toContain(ctx.root);
  });
});
