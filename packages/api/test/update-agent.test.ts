import {
  mkdtemp,
  readFile,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import { createAgent, type CoreContext } from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "update-agent-test-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-update-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { root, ownerId: "local" };
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${TOKEN}` };
}

function jsonHeaders(): Record<string, string> {
  return {
    Authorization: `Bearer ${TOKEN}`,
    "Content-Type": "application/json",
  };
}

function patchAgent(
  app: ReturnType<typeof createApiApp>,
  id: string,
  body: unknown,
): Promise<Response> {
  return Promise.resolve(
    app.request(`/api/agents/${id}`, {
      method: "PATCH",
      headers: jsonHeaders(),
      body: JSON.stringify(body),
    }),
  );
}

describe("PATCH /api/agents/:id", () => {
  it("需要令牌", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents/demo", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });

    expect(response.status).toBe(401);
  });

  it("部分更新配置、保留未知字段并同步生成配置", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      name: "演示",
      description: "原始描述",
      model: "anthropic/claude-sonnet-5",
      thinking: "medium",
      tools: ["read", "bash"],
      prompt: "原始提示词",
      promptMode: "append",
      unknownFields: { memory: { enabled: true } },
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await patchAgent(app, "demo", {
      name: "新名称",
      thinking: "high",
      prompt: "新提示词",
      promptMode: "replace",
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      agent: {
        config: Record<string, unknown>;
        unknownFields: Record<string, unknown>;
        warnings: string[];
      };
      syncError?: unknown;
    };
    expect(body).not.toHaveProperty("syncError");
    expect(body.agent.config).toMatchObject({
      id: "demo",
      name: "新名称",
      description: "原始描述",
      model: "anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read", "bash"],
      prompt: "新提示词",
      promptMode: "replace",
    });
    expect(body.agent.unknownFields).toEqual({
      memory: { enabled: true },
    });
    expect(body.agent.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining("memory")]),
    );
    expect(JSON.stringify(body)).not.toContain(ctx.root);

    const agentPath = join(ctx.root, "agents", "demo");
    const settings = JSON.parse(
      await readFile(
        join(agentPath, "workspace", ".pi", "settings.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(settings.defaultThinkingLevel).toBe("high");
    expect(
      await readFile(
        join(agentPath, "workspace", ".pi", "SYSTEM.md"),
        "utf8",
      ),
    ).toBe("新提示词\n");
  });

  it("允许 inputSchema 和 outputSchema 为 null 以及空数组", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
      tools: ["read"],
      inputSchema: { type: "object" },
      outputSchema: { type: "object" },
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await patchAgent(app, "demo", {
      tools: [],
      extensions: [],
      skills: [],
      inputSchema: null,
      outputSchema: null,
    });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      agent: { config: Record<string, unknown> };
    };
    expect(body.agent.config.tools).toEqual([]);
    expect(body.agent.config.extensions).toEqual([]);
    expect(body.agent.config.skills).toEqual([]);
    expect(body.agent.config).not.toHaveProperty("inputSchema");
    expect(body.agent.config).not.toHaveProperty("outputSchema");

    const saved = JSON.parse(
      await readFile(join(ctx.root, "agents", "demo", "agent.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(saved).not.toHaveProperty("inputSchema");
    expect(saved).not.toHaveProperty("outputSchema");
  });

  it("拒绝 id、未知字段和非法字段类型", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const cases: Array<{ body: Record<string, unknown>; field: string }> = [
      { body: { id: "demo" }, field: "id" },
      { body: { unknown: "x" }, field: "unknown" },
      { body: { name: 1 }, field: "name" },
      { body: { tools: "read" }, field: "tools" },
      { body: { skills: [1] }, field: "skills" },
      { body: { inputSchema: [] }, field: "inputSchema" },
      { body: { outputSchema: "x" }, field: "outputSchema" },
    ];
    for (const item of cases) {
      const response = await patchAgent(app, "demo", item.body);
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        error: { code: string; message: string };
      };
      expect(body.error.code).toBe("INVALID_REQUEST_BODY");
      expect(body.error.message).toContain(item.field);
    }
  });

  it("核心层校验错误映射为 400，Agent 不存在返回 404", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const invalidModel = await patchAgent(app, "demo", { model: "bad" });
    expect(invalidModel.status).toBe(400);
    expect(await invalidModel.json()).toMatchObject({
      error: { code: "INVALID_MODEL" },
    });

    const missingResource = await patchAgent(app, "demo", {
      extensions: ["extensions/missing.ts"],
    });
    expect(missingResource.status).toBe(400);
    const resourceBody = (await missingResource.text()) as string;
    expect(resourceBody).toContain("RESOURCE_NOT_FOUND");
    expect(resourceBody).not.toContain(ctx.root);

    const missingAgent = await patchAgent(app, "missing", { name: "x" });
    expect(missingAgent.status).toBe(404);
    expect(await missingAgent.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });

    const invalidId = await patchAgent(app, "Bad_ID", { name: "x" });
    expect(invalidId.status).toBe(400);
    expect(await invalidId.json()).toMatchObject({
      error: { code: "INVALID_AGENT_ID" },
    });
  });

  it("同步失败时返回 200、已保存的 Agent 和 syncError", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
      unknownFields: { memory: true },
    });
    const workspace = join(ctx.root, "agents", "demo", "workspace");
    await rm(workspace, { recursive: true, force: true });
    await writeFile(workspace, "not a directory", "utf8");
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await patchAgent(app, "demo", { name: "已保存" });

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      agent: {
        config: Record<string, unknown>;
        unknownFields: Record<string, unknown>;
      };
      syncError?: { code: string; message: string; hint?: string };
    };
    expect(body.agent.config.name).toBe("已保存");
    expect(body.agent.unknownFields).toEqual({ memory: true });
    expect(body.syncError).toMatchObject({
      code: expect.any(String),
      message: expect.any(String),
    });
    expect(JSON.stringify(body)).not.toContain(ctx.root);

    const saved = JSON.parse(
      await readFile(join(ctx.root, "agents", "demo", "agent.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(saved.name).toBe("已保存");
    expect(saved.memory).toBe(true);
  });
});

describe("POST /api/agents/:id/sync", () => {
  it("需要令牌", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents/demo/sync", {
      method: "POST",
    });

    expect(response.status).toBe(401);
  });

  it("重新生成配置并返回刷新后的 Agent 详情", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      name: "演示",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
      tools: ["read", "custom_tool"],
      unknownFields: { memory: true },
    });
    const piDir = join(ctx.root, "agents", "demo", "workspace", ".pi");
    await writeFile(join(piDir, "stale.txt"), "old", "utf8");
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents/demo/sync", {
      method: "POST",
      headers: authHeaders(),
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
    expect(body.agent.config.id).toBe("demo");
    expect(body.agent.unknownFields).toEqual({ memory: true });
    expect(body.agent.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("memory"),
        expect.stringContaining("custom_tool"),
      ]),
    );
    expect(JSON.stringify(body)).not.toContain(ctx.root);

    const settings = JSON.parse(
      await readFile(join(piDir, "settings.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(settings.defaultTools).toEqual(["read", "custom_tool"]);
    await expect(readFile(join(piDir, "stale.txt"), "utf8")).rejects.toThrow();
  });

  it("Agent 不存在返回 404，同步错误按约定映射", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
    });
    const configPath = join(ctx.root, "agents", "demo", "agent.json");
    const config = JSON.parse(await readFile(configPath, "utf8")) as Record<
      string,
      unknown
    >;
    await writeFile(
      configPath,
      JSON.stringify({ ...config, extensions: ["extensions/missing.ts"] }),
      "utf8",
    );
    const app = createApiApp({ ctx, token: TOKEN });

    const missing = await app.request("/api/agents/missing/sync", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });

    const failed = await app.request("/api/agents/demo/sync", {
      method: "POST",
      headers: authHeaders(),
    });
    expect(failed.status).toBe(400);
    const failedText = await failed.text();
    expect(failedText).toContain("RESOURCE_NOT_FOUND");
    expect(failedText).not.toContain(ctx.root);
  });
});
