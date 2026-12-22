import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import { createAgent, updateAgent, type CoreContext } from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "copy-archive-test-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-copy-"));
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

function copyAgent(
  app: ReturnType<typeof createApiApp>,
  id: string,
  body: unknown,
): Promise<Response> {
  return Promise.resolve(
    app.request(`/api/agents/${id}/copy`, {
      method: "POST",
      headers: headers(),
      body: JSON.stringify(body),
    }),
  );
}

async function createDemo(ctx: CoreContext): Promise<string> {
  await createAgent(ctx, {
    id: "demo",
    name: "源 Agent",
    description: "源描述",
    model: "anthropic/claude-sonnet-5",
    thinking: "high",
    tools: ["read"],
    prompt: "源提示词",
    promptMode: "replace",
    unknownFields: { memory: { enabled: true } },
  });
  const agentPath = join(ctx.root, "agents", "demo");
  await mkdir(join(agentPath, "extensions", "tool"), { recursive: true });
  await writeFile(
    join(agentPath, "extensions", "tool", "index.js"),
    "export default {};\n",
  );
  await mkdir(join(agentPath, "skills", "helper"), { recursive: true });
  await writeFile(join(agentPath, "skills", "helper", "SKILL.md"), "# Helper\n");
  await updateAgent(ctx, "demo", {
    extensions: ["extensions/tool"],
    skills: ["skills/helper"],
  });
  await writeFile(join(agentPath, "sessions", "chat.json"), "session", "utf8");
  await writeFile(join(agentPath, "logs", "run.log"), "log", "utf8");
  await writeFile(
    join(agentPath, "workspace", "output.txt"),
    "artifact",
    "utf8",
  );
  return agentPath;
}

function detailKeys(): string[] {
  return ["config", "unknownFields", "warnings"];
}

describe("POST /api/agents/:id/copy", () => {
  it("需要令牌", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents/demo/copy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ targetId: "copy" }),
    });

    expect(response.status).toBe(401);
  });

  it("复制成功返回 201 和目标详情，只复制配置与资源", async () => {
    const ctx = await tempContext();
    const sourcePath = await createDemo(ctx);
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await copyAgent(app, "demo", { targetId: "demo-copy" });

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      agent: {
        config: Record<string, unknown>;
        unknownFields: Record<string, unknown>;
      };
    };
    expect(Object.keys(body.agent).sort()).toEqual(detailKeys());
    expect(body.agent.config).toMatchObject({
      id: "demo-copy",
      name: "源 Agent 副本",
      description: "源描述",
      model: "anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read"],
      prompt: "源提示词",
      promptMode: "replace",
      extensions: ["extensions/tool"],
      skills: ["skills/helper"],
    });
    expect(body.agent.unknownFields).toEqual({});
    expect(JSON.stringify(body)).not.toContain(ctx.root);

    const targetPath = join(ctx.root, "agents", "demo-copy");
    expect(
      await readFile(
        join(targetPath, "extensions", "tool", "index.js"),
        "utf8",
      ),
    ).toBe("export default {};\n");
    expect(
      await readFile(
        join(targetPath, "skills", "helper", "SKILL.md"),
        "utf8",
      ),
    ).toBe("# Helper\n");
    const targetSettings = JSON.parse(
      await readFile(
        join(targetPath, "workspace", ".pi", "settings.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(targetSettings.extensions).toEqual([
      join(targetPath, "extensions", "tool"),
    ]);

    const sessions = await readdir(join(targetPath, "sessions"));
    const logs = await readdir(join(targetPath, "logs"));
    expect(sessions).toEqual([]);
    expect(logs).toEqual([]);
    await expect(
      readFile(join(targetPath, "workspace", "output.txt"), "utf8"),
    ).rejects.toThrow();
    await expect(
      readFile(join(sourcePath, "agent.json"), "utf8"),
    ).resolves.toContain('"demo"');
  });

  it("允许指定副本名称", async () => {
    const ctx = await tempContext();
    await createDemo(ctx);
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await copyAgent(app, "demo", {
      targetId: "target",
      name: "目标名称",
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      agent: { config: { name: string; id: string } };
    };
    expect(body.agent.config).toMatchObject({
      id: "target",
      name: "目标名称",
    });
  });

  it("目标已存在、复制到自身和同名副本返回对应冲突错误", async () => {
    const ctx = await tempContext();
    await createDemo(ctx);
    await createAgent(ctx, {
      id: "other",
      name: "其他",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词",
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const exists = await copyAgent(app, "demo", { targetId: "other" });
    expect(exists.status).toBe(409);
    expect(await exists.json()).toMatchObject({
      error: { code: "AGENT_EXISTS" },
    });

    const sameAgent = await copyAgent(app, "demo", { targetId: "demo" });
    expect(sameAgent.status).toBe(409);
    expect(await sameAgent.json()).toMatchObject({
      error: { code: "COPY_SAME_AGENT" },
    });

    const sameName = await copyAgent(app, "demo", {
      targetId: "third",
      name: "源 Agent",
    });
    expect(sameName.status).toBe(409);
    expect(await sameName.json()).toMatchObject({
      error: { code: "COPY_SAME_NAME" },
    });
  });

  it("拒绝缺少或非法 targetId、未知字段和错误类型", async () => {
    const ctx = await tempContext();
    await createDemo(ctx);
    const app = createApiApp({ ctx, token: TOKEN });

    const cases: Array<{ body: Record<string, unknown>; field: string }> = [
      { body: {}, field: "targetId" },
      { body: { targetId: 1 }, field: "targetId" },
      { body: { targetId: "copy", name: 2 }, field: "name" },
      { body: { targetId: "copy", extra: true }, field: "extra" },
    ];
    for (const item of cases) {
      const response = await copyAgent(app, "demo", item.body);
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        error: { code: string; message: string };
      };
      expect(body.error.code).toBe("INVALID_REQUEST_BODY");
      expect(body.error.message).toContain(item.field);
    }

    const invalidId = await copyAgent(app, "demo", { targetId: "Bad_ID" });
    expect(invalidId.status).toBe(400);
    expect(await invalidId.json()).toMatchObject({
      error: { code: "INVALID_AGENT_ID" },
    });

    const missingSource = await copyAgent(app, "missing", {
      targetId: "new-agent",
    });
    expect(missingSource.status).toBe(404);
    expect(await missingSource.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });
  });
});

describe("DELETE /api/agents/:id", () => {
  it("需要令牌", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/agents/demo", {
      method: "DELETE",
    });

    expect(response.status).toBe(401);
  });

  it("归档成功后返回成功结果且不泄露归档路径", async () => {
    const ctx = await tempContext();
    await createDemo(ctx);
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents/demo", {
      method: "DELETE",
      headers: headers(),
    });

    expect(response.status).toBe(200);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ ok: true });
    expect(text).not.toContain(ctx.root);
    expect(text).not.toContain(".trash");

    const trash = await readdir(join(ctx.root, ".trash"));
    expect(trash).toHaveLength(1);
    expect(trash[0]).toMatch(/^demo-\d{14}(-[0-9a-f]{4})?$/);
    await expect(
      readFile(join(ctx.root, "agents", "demo", "agent.json"), "utf8"),
    ).rejects.toThrow();

    const list = await app.request("/api/agents", { headers: headers() });
    expect(await list.json()).toEqual({ agents: [{
        id: "direct-model",
        name: "直连模型",
        description: "直接调用大模型，不加载工具、技能或系统提示词",
        icon: "💬",
        builtIn: true,
        readOnly: true,
        feature: "direct-model",
      }] });
  });

  it("Agent 不存在返回 404，非法 id 返回 400", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });

    const missing = await app.request("/api/agents/missing", {
      method: "DELETE",
      headers: headers(),
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });

    const invalid = await app.request("/api/agents/Bad_ID", {
      method: "DELETE",
      headers: headers(),
    });
    expect(invalid.status).toBe(400);
    expect(await invalid.json()).toMatchObject({
      error: { code: "INVALID_AGENT_ID" },
    });
  });
});
