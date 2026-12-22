import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import { createAgent, type CoreContext } from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "agents-test-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-agents-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { root, ownerId: "local" };
}

function headers(): Record<string, string> {
  return { Authorization: `Bearer ${TOKEN}` };
}

describe("Agent 查询接口", () => {
  it("GET /api/agents 返回有效 Agent 摘要并跳过损坏配置", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "writer",
      name: "写作助手",
      description: "起草和改写中文长文。",
      model: "anthropic/claude-opus-4-5",
      prompt: "负责写作。",
    });
    await createAgent(ctx, {
      id: "coder",
      name: "代码评审",
      description: "审查未提交改动。",
      model: "openai/gpt-5.1",
      prompt: "负责评审。",
    });

    await mkdir(join(ctx.root, "agents", "broken"), { recursive: true });
    await writeFile(
      join(ctx.root, "agents", "broken", "agent.json"),
      "{ invalid json",
      "utf8",
    );
    await mkdir(join(ctx.root, "agents", "missing-config"), {
      recursive: true,
    });

    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents", { headers: headers() });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      agents: [
        {
        id: "direct-model",
        name: "直连模型",
        description: "直接调用大模型，不加载工具、技能或系统提示词",
        icon: "💬",
        builtIn: true,
        readOnly: true,
        feature: "direct-model",
      },
        {
          id: "coder",
          name: "代码评审",
          description: "审查未提交改动。",
          model: "openai/gpt-5.1",
        },
        {
          id: "writer",
          name: "写作助手",
          description: "起草和改写中文长文。",
          model: "anthropic/claude-opus-4-5",
        },
      ],
    });
  });

  it("GET /api/agents 没有用户 Agent 时只返回内置 Agent", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents", { headers: headers() });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      agents: [
        {
        id: "direct-model",
        name: "直连模型",
        description: "直接调用大模型，不加载工具、技能或系统提示词",
        icon: "💬",
        builtIn: true,
        readOnly: true,
        feature: "direct-model",
      },
      ],
    });
  });

  it("GET /api/agents 需要令牌", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents");

    expect(response.status).toBe(401);
  });

  it("GET /api/agents/:id 返回配置、未知字段和警告且不泄露绝对路径", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      name: "演示 Agent",
      description: "演示描述",
      model: "anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read", "git_diff"],
      prompt: "演示提示词。",
      promptMode: "replace",
      kind: "tool",
      runtime: "pi-sdk",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      outputSchema: { type: "object" },
      unknownFields: { memory: { enabled: true, scope: "workspace" } },
    });

    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents/demo", {
      headers: headers(),
    });

    expect(response.status).toBe(200);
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
      tools: ["read", "git_diff"],
      prompt: "演示提示词。",
      promptMode: "replace",
      extensions: [],
      skills: [],
      kind: "tool",
      runtime: "pi-sdk",
      inputSchema: { type: "object", properties: { text: { type: "string" } } },
      outputSchema: { type: "object" },
    });
    expect(body.agent.unknownFields).toEqual({
      memory: { enabled: true, scope: "workspace" },
    });
    expect(body.agent.warnings).toEqual(
      expect.arrayContaining([
        'agent.json 含未知字段 "memory"，已原样保留。',
        expect.stringContaining("git_diff"),
      ]),
    );
    expect(JSON.stringify(body)).not.toContain(ctx.root);
  });

  it("GET /api/agents/:id 在 Agent 不存在时返回 404", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents/missing", {
      headers: headers(),
    });

    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });
  });

  it("GET /api/agents/:id 的错误响应不暴露绝对路径", async () => {
    const ctx = await tempContext();
    await mkdir(join(ctx.root, "agents", "broken"), { recursive: true });
    await writeFile(
      join(ctx.root, "agents", "broken", "agent.json"),
      "{ invalid json",
      "utf8",
    );
    const app = createApiApp({ ctx, token: TOKEN });

    const missing = await app.request("/api/agents/missing", {
      headers: headers(),
    });
    expect(missing.status).toBe(404);
    const missingText = await missing.text();
    expect(missingText).toContain("不存在");
    expect(missingText).not.toContain(ctx.root);

    const broken = await app.request("/api/agents/broken", {
      headers: headers(),
    });
    expect(broken.status).toBe(400);
    const brokenText = await broken.text();
    expect(brokenText).toContain("INVALID_AGENT_JSON");
    expect(brokenText).not.toContain(ctx.root);
  });

  it("GET /api/agents/:id 在 id 非法时返回 400", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents/Bad_ID", {
      headers: headers(),
    });

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      error: { code: "INVALID_AGENT_ID" },
    });
  });
});
