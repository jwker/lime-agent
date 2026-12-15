import {
  mkdir,
  readFile,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAgent } from "../src/create.js";
import { loadAgent } from "../src/config.js";
import { agentDir, workspaceDir } from "../src/paths.js";
import { updateAgent } from "../src/update.js";
import { createTempRoot, pathExists } from "./helpers.js";

async function createDemo(
  temp: Awaited<ReturnType<typeof createTempRoot>>,
): Promise<string> {
  await createAgent(temp.ctx, {
    id: "demo",
    name: "演示",
    description: "原始描述",
    model: "anthropic/claude-sonnet-5",
    thinking: "medium",
    tools: ["read", "bash"],
    prompt: "原始提示词",
    promptMode: "append",
    inputSchema: { type: "object", properties: { old: { type: "string" } } },
    outputSchema: { type: "object" },
    unknownFields: { memory: { enabled: true } },
  });
  return agentDir(temp.ctx, "demo");
}

async function readAgentJson(agentPath: string): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(join(agentPath, "agent.json"), "utf8")) as Record<
    string,
    unknown
  >;
}

describe("updateAgent", () => {
  it("部分更新仅覆盖提供的字段、保留未知字段并同步 .pi", async () => {
    const temp = await createTempRoot();
    const agentPath = await createDemo(temp);

    const result = await updateAgent(temp.ctx, "demo", {
      name: "新名称",
      thinking: "high",
      prompt: "新提示词",
      promptMode: "replace",
    });

    expect(result.syncError).toBeUndefined();
    expect(result.agent.config).toMatchObject({
      id: "demo",
      name: "新名称",
      description: "原始描述",
      model: "anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read", "bash"],
      prompt: "新提示词",
      promptMode: "replace",
      extensions: [],
      skills: [],
    });
    expect(result.agent.unknownFields).toEqual({
      memory: { enabled: true },
    });
    expect(result.agent.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining("memory")]),
    );

    const saved = await readAgentJson(agentPath);
    expect(saved).toMatchObject({
      name: "新名称",
      thinking: "high",
      prompt: "新提示词",
      promptMode: "replace",
      memory: { enabled: true },
    });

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
    expect(
      await pathExists(
        join(agentPath, "workspace", ".pi", "APPEND_SYSTEM.md"),
      ),
    ).toBe(false);
  });

  it("允许清除输入输出模式并支持空 tools、extensions 和 skills", async () => {
    const temp = await createTempRoot();
    const agentPath = await createDemo(temp);

    const result = await updateAgent(temp.ctx, "demo", {
      tools: [],
      extensions: [],
      skills: [],
      inputSchema: null,
      outputSchema: null,
    });

    expect(result.agent.config.tools).toEqual([]);
    expect(result.agent.config.extensions).toEqual([]);
    expect(result.agent.config.skills).toEqual([]);
    expect(result.agent.config).not.toHaveProperty("inputSchema");
    expect(result.agent.config).not.toHaveProperty("outputSchema");

    const saved = await readAgentJson(agentPath);
    expect(saved).not.toHaveProperty("inputSchema");
    expect(saved).not.toHaveProperty("outputSchema");

    const settings = JSON.parse(
      await readFile(
        join(agentPath, "workspace", ".pi", "settings.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(settings.defaultTools).toEqual([]);
    expect(settings.extensions).toEqual([]);
    expect(settings.skills).toEqual([]);
  });

  it("id 与路径参数不一致时拒绝且不修改磁盘", async () => {
    const temp = await createTempRoot();
    const agentPath = await createDemo(temp);
    const before = await readFile(join(agentPath, "agent.json"), "utf8");

    await expect(
      updateAgent(temp.ctx, "demo", { id: "other", name: "改名" }),
    ).rejects.toMatchObject({ code: "AGENT_ID_MISMATCH" });

    expect(await readFile(join(agentPath, "agent.json"), "utf8")).toBe(before);
  });

  it("Agent 不存在时抛出 AGENT_NOT_FOUND", async () => {
    const temp = await createTempRoot();

    await expect(
      updateAgent(temp.ctx, "missing", { name: "x" }),
    ).rejects.toMatchObject({ code: "AGENT_NOT_FOUND" });
  });

  it("配置校验失败时不写入磁盘", async () => {
    const temp = await createTempRoot();
    const agentPath = await createDemo(temp);
    const before = await readFile(join(agentPath, "agent.json"), "utf8");

    await expect(
      updateAgent(temp.ctx, "demo", { model: "没有斜杠" }),
    ).rejects.toMatchObject({ code: "INVALID_MODEL" });
    await expect(
      updateAgent(temp.ctx, "demo", {
        thinking: "bogus" as unknown as "high",
      }),
    ).rejects.toMatchObject({ code: "INVALID_AGENT_CONFIG" });
    await expect(
      updateAgent(temp.ctx, "demo", { prompt: "   " }),
    ).rejects.toMatchObject({ code: "INVALID_AGENT_CONFIG" });

    expect(await readFile(join(agentPath, "agent.json"), "utf8")).toBe(before);
  });

  it("资源路径不存在、越界或通过符号链接逃出时不写入磁盘", async () => {
    const temp = await createTempRoot();
    const agentPath = await createDemo(temp);
    const before = await readFile(join(agentPath, "agent.json"), "utf8");

    await expect(
      updateAgent(temp.ctx, "demo", {
        extensions: ["extensions/missing.ts"],
      }),
    ).rejects.toMatchObject({ code: "RESOURCE_NOT_FOUND" });
    await expect(
      updateAgent(temp.ctx, "demo", {
        extensions: ["extensions/../outside.ts"],
      }),
    ).rejects.toMatchObject({ code: "INVALID_AGENT_CONFIG" });

    const outside = join(temp.root, "outside.ts");
    await writeFile(outside, "export {};", "utf8");
    await symlink(outside, join(agentPath, "extensions", "evil.ts"));
    await expect(
      updateAgent(temp.ctx, "demo", { extensions: ["extensions/evil.ts"] }),
    ).rejects.toMatchObject({ code: "RESOURCE_PATH_ESCAPE" });

    expect(await readFile(join(agentPath, "agent.json"), "utf8")).toBe(before);
  });

  it("写入成功后同步失败时保留新配置并返回 syncError", async () => {
    const temp = await createTempRoot();
    const agentPath = await createDemo(temp);
    const workspace = workspaceDir(temp.ctx, "demo");
    await rm(workspace, { recursive: true, force: true });
    await writeFile(workspace, "not a directory", "utf8");

    const result = await updateAgent(temp.ctx, "demo", {
      name: "已保存名称",
      prompt: "已保存提示词",
    });

    expect(result.agent.config).toMatchObject({
      id: "demo",
      name: "已保存名称",
      prompt: "已保存提示词",
    });
    expect(result.syncError).toMatchObject({
      code: expect.any(String),
      message: expect.any(String),
    });

    const saved = await readAgentJson(agentPath);
    expect(saved).toMatchObject({
      name: "已保存名称",
      prompt: "已保存提示词",
      memory: { enabled: true },
    });
    const reloaded = await loadAgent(temp.ctx, "demo");
    expect(reloaded.config.name).toBe("已保存名称");
    expect(reloaded.config.prompt).toBe("已保存提示词");
  });

  it("资源路径存在时可以更新扩展和技能列表", async () => {
    const temp = await createTempRoot();
    const agentPath = await createDemo(temp);
    await mkdir(join(agentPath, "extensions"), { recursive: true });
    await writeFile(join(agentPath, "extensions", "tool.ts"), "export {};");
    await mkdir(join(agentPath, "skills", "helper"), { recursive: true });
    await writeFile(join(agentPath, "skills", "helper", "SKILL.md"), "# Hi");

    const result = await updateAgent(temp.ctx, "demo", {
      extensions: ["extensions/tool.ts"],
      skills: ["skills/helper"],
    });

    expect(result.agent.config.extensions).toEqual(["extensions/tool.ts"]);
    expect(result.agent.config.skills).toEqual(["skills/helper"]);
    const settings = JSON.parse(
      await readFile(
        join(agentPath, "workspace", ".pi", "settings.json"),
        "utf8",
      ),
    ) as Record<string, unknown>;
    expect(settings.extensions).toEqual([join(agentPath, "extensions", "tool.ts")]);
    expect(settings.skills).toEqual([join(agentPath, "skills", "helper")]);
  });
});
