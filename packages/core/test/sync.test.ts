import {
  mkdir,
  readFile,
  readdir,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAgent } from "../src/create.js";
import {
  ensureAgentDirsAt,
  ensureRoot,
  cleanupStaleBackups,
  workspaceDir,
} from "../src/paths.js";
import { buildSettings, syncAgent, syncAgentAt } from "../src/sync.js";
import {
  createTempRoot,
  makeConfig,
  pathExists,
  type TempRoot,
} from "./helpers.js";

function configFor(agentPath: string, overrides: Record<string, unknown> = {}) {
  return makeConfig({ id: "demo", ...overrides }, agentPath);
}

async function setupAgent(temp: TempRoot): Promise<string> {
  const agentPath = join(temp.root, "agents", "demo");
  await mkdir(agentPath, { recursive: true });
  await ensureAgentDirsAt(agentPath);
  return agentPath;
}

async function userPiDir(temp: TempRoot): Promise<string> {
  const dir = join(temp.root, "user-pi");
  await mkdir(dir, { recursive: true });
  return dir;
}

async function readPiFile(
  agentPath: string,
  name: string,
): Promise<string> {
  return readFile(join(agentPath, "workspace", ".pi", name), "utf8");
}

async function readSettings(
  agentPath: string,
): Promise<Record<string, unknown>> {
  return JSON.parse(await readPiFile(agentPath, "settings.json")) as Record<
    string,
    unknown
  >;
}

describe("buildSettings", () => {
  it("映射模型、推理强度、工具和 sessionDir", () => {
    const config = makeConfig({
      model: "openrouter/anthropic/claude-sonnet-5",
      thinking: "high",
      tools: ["read", "bash"],
    });

    expect(buildSettings(config, "/agents/demo")).toEqual({
      defaultProvider: "openrouter",
      defaultModel: "anthropic/claude-sonnet-5",
      defaultThinkingLevel: "high",
      defaultTools: ["read", "bash"],
      extensions: [],
      skills: [],
      sessionDir: "../sessions",
    });
  });

  it("扩展和技能写成绝对路径", () => {
    const config = makeConfig({
      extensions: ["extensions/a.ts"],
      skills: ["skills/weekly"],
    });

    const settings = buildSettings(config, "/agents/demo");
    expect(settings.extensions).toEqual(["/agents/demo/extensions/a.ts"]);
    expect(settings.skills).toEqual(["/agents/demo/skills/weekly"]);
  });
});

describe("syncAgentAt", () => {
  it("写入 settings.json 和 APPEND_SYSTEM.md", async () => {
    const temp = await createTempRoot();
    const agentPath = await setupAgent(temp);
    const env = { PI_CODING_AGENT_DIR: await userPiDir(temp) };

    await syncAgentAt(agentPath, configFor(agentPath), { env });

    expect(await readSettings(agentPath)).toEqual({
      defaultProvider: "anthropic",
      defaultModel: "claude-sonnet-5",
      defaultThinkingLevel: "medium",
      defaultTools: ["read", "bash", "edit", "write", "grep", "find", "ls"],
      extensions: [],
      skills: [],
      sessionDir: "../sessions",
    });
    expect(await readPiFile(agentPath, "APPEND_SYSTEM.md")).toBe(
      "You are a helpful assistant.\n",
    );
  });

  it("扩展和技能按 Agent 目录写成绝对路径", async () => {
    const temp = await createTempRoot();
    const agentPath = await setupAgent(temp);
    await mkdir(join(agentPath, "extensions", "tool"), { recursive: true });
    await writeFile(join(agentPath, "extensions", "tool", "index.ts"), "");
    await mkdir(join(agentPath, "skills", "helper"), { recursive: true });
    await writeFile(join(agentPath, "skills", "helper", "SKILL.md"), "");

    await syncAgentAt(
      agentPath,
      configFor(agentPath, {
        extensions: ["extensions/tool"],
        skills: ["skills/helper"],
      }),
      { env: { PI_CODING_AGENT_DIR: await userPiDir(temp) } },
    );

    const settings = await readSettings(agentPath);
    expect(settings.extensions).toEqual([join(agentPath, "extensions", "tool")]);
    expect(settings.skills).toEqual([join(agentPath, "skills", "helper")]);
  });

  it("资源不存在时先报错，且不替换已有的 .pi", async () => {
    const temp = await createTempRoot();
    const agentPath = await setupAgent(temp);
    const env = { PI_CODING_AGENT_DIR: await userPiDir(temp) };

    await syncAgentAt(
      agentPath,
      configFor(agentPath, { prompt: "旧提示词" }),
      { env },
    );
    const before = await readPiFile(agentPath, "APPEND_SYSTEM.md");

    await expect(
      syncAgentAt(
        agentPath,
        configFor(agentPath, { extensions: ["extensions/missing"] }),
        { env },
      ),
    ).rejects.toMatchObject({ code: "RESOURCE_NOT_FOUND" });

    expect(await readPiFile(agentPath, "APPEND_SYSTEM.md")).toBe(before);
    const workspaceEntries = await readdir(workspaceDir(temp.ctx, "demo"));
    expect(workspaceEntries.some((name) => name.startsWith(".pi.tmp-"))).toBe(
      false,
    );
  });

  it("用户级 APPEND_SYSTEM.md 不合并进生成配置", async () => {
    const temp = await createTempRoot();
    const agentPath = await setupAgent(temp);
    const userDir = await userPiDir(temp);
    await writeFile(join(userDir, "APPEND_SYSTEM.md"), "GLOBAL");

    await syncAgentAt(
      agentPath,
      configFor(agentPath, { prompt: "AGENT" }),
      { env: { PI_CODING_AGENT_DIR: userDir } },
    );

    expect(await readPiFile(agentPath, "APPEND_SYSTEM.md")).toBe("AGENT\n");
  });

  it("用户级 APPEND_SYSTEM.md 缺失时只写 Agent 提示词", async () => {
    const temp = await createTempRoot();
    const agentPath = await setupAgent(temp);
    const env = { PI_CODING_AGENT_DIR: await userPiDir(temp) };

    await syncAgentAt(agentPath, configFor(agentPath), { env });

    expect(await readPiFile(agentPath, "APPEND_SYSTEM.md")).toBe(
      "You are a helpful assistant.\n",
    );
  });

  it("replace 模式写 SYSTEM.md，不合并用户级 APPEND_SYSTEM.md", async () => {
    const temp = await createTempRoot();
    const agentPath = await setupAgent(temp);
    const userDir = await userPiDir(temp);
    await writeFile(join(userDir, "APPEND_SYSTEM.md"), "GLOBAL");

    await syncAgentAt(
      agentPath,
      configFor(agentPath, {
        prompt: "AGENT",
        promptMode: "replace",
      }),
      { env: { PI_CODING_AGENT_DIR: userDir } },
    );

    expect(await readPiFile(agentPath, "SYSTEM.md")).toBe("AGENT\n");
    expect(
      await pathExists(join(agentPath, "workspace", ".pi", "APPEND_SYSTEM.md")),
    ).toBe(false);
  });

  it("重复同步时旧 .pi 变成备份，新配置完整生效", async () => {
    const temp = await createTempRoot();
    const agentPath = await setupAgent(temp);
    const env = { PI_CODING_AGENT_DIR: await userPiDir(temp) };

    await syncAgentAt(
      agentPath,
      configFor(agentPath, { prompt: "旧提示词" }),
      { env },
    );
    await syncAgentAt(
      agentPath,
      configFor(agentPath, { prompt: "新提示词", thinking: "high" }),
      { env },
    );

    expect(await readPiFile(agentPath, "APPEND_SYSTEM.md")).toBe("新提示词\n");
    expect((await readSettings(agentPath)).defaultThinkingLevel).toBe("high");

    const workspace = workspaceDir(temp.ctx, "demo");
    const backups = (await readdir(workspace)).filter((name) =>
      name.startsWith(".pi.bak-"),
    );
    expect(backups).toHaveLength(1);
    expect(
      await readFile(
        join(workspace, backups[0]!, "APPEND_SYSTEM.md"),
        "utf8",
      ),
    ).toBe("旧提示词\n");
  });

  it("同步时 .pi 缺失会直接重建", async () => {
    const temp = await createTempRoot();
    const agentPath = await setupAgent(temp);
    const env = { PI_CODING_AGENT_DIR: await userPiDir(temp) };

    await syncAgentAt(agentPath, configFor(agentPath), { env });
    await rm(join(agentPath, "workspace", ".pi"), {
      recursive: true,
      force: true,
    });

    await syncAgentAt(agentPath, configFor(agentPath), { env });

    expect(
      await pathExists(join(agentPath, "workspace", ".pi", "settings.json")),
    ).toBe(true);
    const backups = (
      await readdir(workspaceDir(temp.ctx, "demo"))
    ).filter((name) => name.startsWith(".pi.bak-"));
    expect(backups).toEqual([]);
  });

  it("syncAgent 读取 agent.json 并重建缺失的 .pi", async () => {
    const temp = await createTempRoot();
    await createAgent(temp.ctx, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "hello",
    });
    const agentPath = join(temp.root, "agents", "demo");
    await rm(join(agentPath, "workspace", ".pi"), {
      recursive: true,
      force: true,
    });

    await syncAgent(temp.ctx, "demo");

    expect(
      await readFile(
        join(agentPath, "workspace", ".pi", "APPEND_SYSTEM.md"),
        "utf8",
      ),
    ).toContain("hello\n");
  });
});

describe("cleanupStaleBackups", () => {
  it("只删除超过 TTL 的 .pi.bak-* 目录", async () => {
    const temp = await createTempRoot();
    await ensureRoot(temp.ctx);

    const now = new Date("2026-12-14T12:00:00Z");
    const oldTime = new Date(now.getTime() - 25 * 60 * 60 * 1000);
    const newTime = new Date(now.getTime() - 60 * 60 * 1000);

    const workspaces = [
      join(temp.root, "agents", "alpha", "workspace"),
      join(temp.root, "agents", "beta", "workspace"),
    ];
    for (const workspace of workspaces) {
      await mkdir(join(workspace, ".pi.bak-old"), { recursive: true });
      await writeFile(join(workspace, ".pi.bak-old", "settings.json"), "{}");
      await utimes(join(workspace, ".pi.bak-old"), oldTime, oldTime);

      await mkdir(join(workspace, ".pi.bak-new"), { recursive: true });
      await utimes(join(workspace, ".pi.bak-new"), newTime, newTime);

      await writeFile(join(workspace, ".pi.bak-file"), "not a directory");
      await utimes(join(workspace, ".pi.bak-file"), oldTime, oldTime);

      await mkdir(join(workspace, ".pi"), { recursive: true });
    }

    const legacyBuiltInBackup = join(
      temp.root,
      "agents",
      "direct-model",
      "workspace",
      ".pi.bak-old",
    );
    await mkdir(legacyBuiltInBackup, { recursive: true });
    await utimes(legacyBuiltInBackup, oldTime, oldTime);

    await cleanupStaleBackups(temp.ctx, { now });

    for (const workspace of workspaces) {
      expect(await pathExists(join(workspace, ".pi.bak-old"))).toBe(false);
      expect(await pathExists(join(workspace, ".pi.bak-new"))).toBe(true);
      expect(await pathExists(join(workspace, ".pi"))).toBe(true);
      // 非目录的同名条目不动，避免误删用户文件。
      expect(await pathExists(join(workspace, ".pi.bak-file"))).toBe(true);
    }
    expect(await pathExists(legacyBuiltInBackup)).toBe(true);
  });

  it("数据目录或 workspace 缺失时静默跳过", async () => {
    const temp = await createTempRoot();

    await expect(cleanupStaleBackups(temp.ctx)).resolves.toBeUndefined();
  });
});
