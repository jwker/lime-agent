import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import {
  createAgent,
  sessionsDir,
  workspaceDir,
  type CoreContext,
} from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "agent-icons-test-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-icons-"));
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

function patchAgent(
  app: ReturnType<typeof createApiApp>,
  id: string,
  body: unknown,
): Promise<Response> {
  return Promise.resolve(
    app.request(`/api/agents/${id}`, {
      method: "PATCH",
      headers: headers(),
      body: JSON.stringify(body),
    }),
  );
}

async function writeAgentJson(
  ctx: CoreContext,
  id: string,
  extra: Record<string, unknown>,
): Promise<void> {
  const dir = join(ctx.root, "agents", id);
  await mkdir(dir, { recursive: true });
  await writeFile(
    join(dir, "agent.json"),
    JSON.stringify({
      id,
      name: id,
      description: "",
      model: "anthropic/claude-sonnet-5",
      thinking: "medium",
      tools: ["read"],
      prompt: "提示词。",
      promptMode: "append",
      extensions: [],
      skills: [],
      kind: "conversational",
      runtime: "pi-cli",
      ...extra,
    }),
    "utf8",
  );
}

async function writeChatSession(
  ctx: CoreContext,
  agentId: string,
  sessionId: string,
  timestamp: string,
): Promise<void> {
  const workspace = await realpath(workspaceDir(ctx, agentId));
  const sessionsRoot = sessionsDir(ctx, agentId);
  await mkdir(sessionsRoot, { recursive: true });
  const lines = [
    {
      type: "session",
      version: 3,
      id: sessionId,
      timestamp,
      cwd: workspace,
    },
    {
      type: "message",
      id: "u1",
      parentId: null,
      timestamp,
      message: {
        role: "user",
        content: `${sessionId} 消息`,
        timestamp: Date.parse(timestamp),
      },
    },
  ];
  await writeFile(
    join(sessionsRoot, `${sessionId}.jsonl`),
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
    "utf8",
  );
}

describe("Agent icon API 契约", () => {
  it("创建 Agent 接受并规范化 icon，写入配置但不影响同步设置与提示词", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await postAgent(app, {
      id: "demo",
      name: "演示",
      model: "anthropic/claude-sonnet-5",
      prompt: "演示提示词。",
      icon: " 🦊 ",
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      agent: { config: Record<string, unknown>; warnings: string[] };
    };
    expect(body.agent.config.icon).toBe("🦊");
    expect(body.agent.warnings).toEqual([]);

    const agentPath = join(ctx.root, "agents", "demo");
    const saved = JSON.parse(
      await readFile(join(agentPath, "agent.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(saved.icon).toBe("🦊");

    const settingsText = await readFile(
      join(agentPath, "workspace", ".pi", "settings.json"),
      "utf8",
    );
    const settings = JSON.parse(settingsText) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(settings, "icon")).toBe(false);
    expect(settingsText).not.toContain("🦊");
    expect(
      await readFile(join(agentPath, "workspace", ".pi", "APPEND_SYSTEM.md"), "utf8"),
    ).toBe("演示提示词。\n");
  });

  it("创建 Agent 省略 icon 时响应与配置文件都不写入该字段", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await postAgent(app, {
      id: "minimal",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词。",
    });

    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      agent: { config: Record<string, unknown> };
    };
    expect(Object.prototype.hasOwnProperty.call(body.agent.config, "icon")).toBe(
      false,
    );
    const saved = JSON.parse(
      await readFile(
        join(ctx.root, "agents", "minimal", "agent.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(Object.prototype.hasOwnProperty.call(saved, "icon")).toBe(false);
  });

  it("创建 Agent 拒绝非法 icon 并返回一致的 4xx 错误结构", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });
    const invalidIcons: unknown[] = [
      "",
      "   ",
      "🤖🤖",
      "a b",
      123,
      null,
      true,
      [],
    ];

    for (const icon of invalidIcons) {
      const response = await postAgent(app, {
        id: "demo",
        model: "anthropic/claude-sonnet-5",
        prompt: "提示词。",
        icon,
      });
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        error: { code: string; message: string };
      };
      expect(body.error.code).toMatch(/^INVALID_(REQUEST_BODY|AGENT_CONFIG)$/);
      expect(body.error.message).toContain("icon");
    }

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

  it("列表与详情仅在设置 icon 时带出该字段", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "with-icon",
      name: "有图标",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词。",
      icon: "🦊",
    });
    await createAgent(ctx, {
      id: "without-icon",
      name: "无图标",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词。",
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const listResponse = await app.request("/api/agents", {
      headers: headers(),
    });
    expect(listResponse.status).toBe(200);
    const listBody = (await listResponse.json()) as {
      agents: Array<Record<string, unknown>>;
    };
    const byId = Object.fromEntries(
      listBody.agents.map((agent) => [agent.id, agent]),
    );
    expect(byId["with-icon"]!.icon).toBe("🦊");
    expect(
      Object.prototype.hasOwnProperty.call(byId["without-icon"]!, "icon"),
    ).toBe(false);

    const withIcon = await app.request("/api/agents/with-icon", {
      headers: headers(),
    });
    expect(
      ((await withIcon.json()) as { agent: { config: Record<string, unknown> } })
        .agent.config.icon,
    ).toBe("🦊");

    const withoutIcon = await app.request("/api/agents/without-icon", {
      headers: headers(),
    });
    const withoutBody = (await withoutIcon.json()) as {
      agent: { config: Record<string, unknown> };
    };
    expect(
      Object.prototype.hasOwnProperty.call(withoutBody.agent.config, "icon"),
    ).toBe(false);
  });

  it("更新 Agent 设置 icon、持久化并拒绝 null 与非法值", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "demo",
      name: "演示",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词。",
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const updated = await patchAgent(app, "demo", { icon: " 🐳 " });
    expect(updated.status).toBe(200);
    const updatedBody = (await updated.json()) as {
      agent: { config: Record<string, unknown> };
    };
    expect(updatedBody.agent.config.icon).toBe("🐳");
    const saved = JSON.parse(
      await readFile(join(ctx.root, "agents", "demo", "agent.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(saved.icon).toBe("🐳");

    for (const invalid of [null, "", "  ", "🐳🐳", 42]) {
      const response = await patchAgent(app, "demo", { icon: invalid });
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        error: { message: string };
      };
      expect(body.error.message).toContain("icon");
    }

    const detail = await app.request("/api/agents/demo", {
      headers: headers(),
    });
    expect(
      ((await detail.json()) as { agent: { config: Record<string, unknown> } })
        .agent.config.icon,
    ).toBe("🐳");

    const partial = await patchAgent(app, "demo", { name: "新名称" });
    expect(partial.status).toBe(200);
    expect(
      ((await partial.json()) as { agent: { config: Record<string, unknown> } })
        .agent.config.icon,
    ).toBe("🐳");
  });

  it("复制 Agent 继承 icon，源 Agent 未设置时副本也不写入", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "source",
      name: "源 Agent",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词。",
      icon: "🦊",
    });
    await createAgent(ctx, {
      id: "plain",
      name: "普通 Agent",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词。",
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents/source/copy", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ targetId: "source-copy" }),
    });
    expect(response.status).toBe(201);
    const body = (await response.json()) as {
      agent: { config: Record<string, unknown> };
    };
    expect(body.agent.config).toMatchObject({
      id: "source-copy",
      icon: "🦊",
    });
    const saved = JSON.parse(
      await readFile(
        join(ctx.root, "agents", "source-copy", "agent.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(saved.icon).toBe("🦊");

    const plainResponse = await app.request("/api/agents/plain/copy", {
      method: "POST",
      headers: headers(),
      body: JSON.stringify({ targetId: "plain-copy" }),
    });
    expect(plainResponse.status).toBe(201);
    const plainBody = (await plainResponse.json()) as {
      agent: { config: Record<string, unknown> };
    };
    expect(
      Object.prototype.hasOwnProperty.call(plainBody.agent.config, "icon"),
    ).toBe(false);
  });

  it("跨 Agent 会话摘要的 agent 对象带出可选 icon", async () => {
    const ctx = await tempContext();
    await createAgent(ctx, {
      id: "alpha",
      name: "Alpha",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词。",
      icon: "🦊",
    });
    await createAgent(ctx, {
      id: "beta",
      name: "Beta",
      model: "anthropic/claude-sonnet-5",
      prompt: "提示词。",
    });
    await writeChatSession(ctx, "alpha", "s1", "2026-12-15T09:00:00.000Z");
    await writeChatSession(ctx, "beta", "s2", "2026-12-15T08:00:00.000Z");
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/chat/sessions", {
      headers: headers(),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      sessions: Array<{
        id: string;
        agent: Record<string, unknown>;
      }>;
    };
    const byId = Object.fromEntries(
      body.sessions.map((session) => [session.id, session]),
    );
    expect(byId.s1!.agent).toEqual({ id: "alpha", name: "Alpha", icon: "🦊" });
    expect(byId.s2!.agent).toEqual({ id: "beta", name: "Beta" });
  });

  it("agent.json 中 icon 被识别为已知字段，非法值加载时报可读错误", async () => {
    const ctx = await tempContext();
    await writeAgentJson(ctx, "manual", {
      icon: "🦊",
      futureField: { kept: true },
    });
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents/manual", {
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
    expect(body.agent.config.icon).toBe("🦊");
    expect(body.agent.unknownFields).toEqual({ futureField: { kept: true } });
    expect(body.agent.warnings).toHaveLength(1);
    expect(body.agent.warnings[0]).toContain("futureField");
    expect(body.agent.warnings[0]).not.toContain("icon");

    await writeAgentJson(ctx, "broken", { icon: 42 });
    const broken = await app.request("/api/agents/broken", {
      headers: headers(),
    });
    expect(broken.status).toBe(400);
    const brokenBody = (await broken.json()) as {
      error: { code: string; message: string };
    };
    expect(brokenBody.error.code).toBe("INVALID_AGENT_CONFIG");
    expect(brokenBody.error.message).toContain("icon");
  });
});
