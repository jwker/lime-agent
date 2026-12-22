import {
  lstat,
  mkdir,
  readFile,
  readdir,
  symlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  copyAgent,
  createAgent,
  listAgents,
  removeAgent,
  type CreateAgentInput,
} from "../src/create.js";
import {
  loadAgent,
  writeAgentConfig,
} from "../src/config.js";
import { agentDir, agentsDir, trashDir } from "../src/paths.js";
import { buildSettings } from "../src/sync.js";
import { createTempRoot, makeConfig, makeDraft, pathExists } from "./helpers.js";

function input(overrides: Record<string, unknown> = {}): CreateAgentInput {
  return makeDraft(overrides) as unknown as CreateAgentInput;
}

async function readSettings(agentPath: string): Promise<Record<string, unknown>> {
  return JSON.parse(
    await readFile(join(agentPath, "workspace", ".pi", "settings.json"), "utf8"),
  ) as Record<string, unknown>;
}

async function addSourceResources(
  ctx: Parameters<typeof loadAgent>[0],
  id: string,
): Promise<string> {
  const loaded = await loadAgent(ctx, id);
  await mkdir(join(loaded.agentPath, "extensions", "tool"), {
    recursive: true,
  });
  await writeFile(
    join(loaded.agentPath, "extensions", "tool", "index.js"),
    "export default {};\n",
  );
  await mkdir(join(loaded.agentPath, "skills", "helper"), { recursive: true });
  await writeFile(
    join(loaded.agentPath, "skills", "helper", "SKILL.md"),
    "# Helper\n",
  );

  await writeAgentConfig(
    loaded.agentPath,
    {
      ...loaded.config,
      extensions: ["extensions/tool"],
      skills: ["skills/helper"],
    },
    loaded.unknownFields,
  );

  return loaded.agentPath;
}

describe("createAgent", () => {
  it("创建目录结构、写入配置并同步 .pi", async () => {
    const temp = await createTempRoot();
    const config = await createAgent(temp.ctx, input({ name: "演示" }));

    expect(config.id).toBe("demo");
    expect(config.name).toBe("演示");

    const agentPath = agentDir(temp.ctx, "demo");
    const entries = (await readdir(agentPath)).sort();
    expect(entries).toEqual(
      [
        "agent.json",
        "extensions",
        "library",
        "logs",
        "memory",
        "sessions",
        "skills",
        "workspace",
      ].sort(),
    );

    const settings = await readSettings(agentPath);
    expect(settings).toMatchObject({
      defaultProvider: "anthropic",
      defaultModel: "claude-sonnet-5",
      defaultThinkingLevel: "medium",
      sessionDir: "../sessions",
    });
    expect(settings.extensions).toEqual([]);
    expect(settings.skills).toEqual([]);

    expect(
      await readFile(
        join(agentPath, "workspace", ".pi", "APPEND_SYSTEM.md"),
        "utf8",
      ),
    ).toContain("You are a helpful assistant.\n");
  });

  it("promptMode=replace 写入 SYSTEM.md", async () => {
    const temp = await createTempRoot();
    const agentPath = agentDir(temp.ctx, "demo");
    await createAgent(temp.ctx, input({ promptMode: "replace" }));

    expect(
      await readFile(
        join(agentPath, "workspace", ".pi", "SYSTEM.md"),
        "utf8",
      ),
    ).toBe("You are a helpful assistant.\n");
    expect(
      await pathExists(join(agentPath, "workspace", ".pi", "APPEND_SYSTEM.md")),
    ).toBe(false);
  });

  it("重复创建同一个 id 时报错", async () => {
    const temp = await createTempRoot();
    await createAgent(temp.ctx, input());

    await expect(createAgent(temp.ctx, input())).rejects.toMatchObject({
      code: "AGENT_EXISTS",
    });
  });

  it("同步失败时清理临时目录且不留下 Agent", async () => {
    const temp = await createTempRoot();

    await expect(
      createAgent(
        temp.ctx,
        input({ extensions: ["extensions/missing"] }),
      ),
    ).rejects.toMatchObject({ code: "RESOURCE_NOT_FOUND" });

    await expect(
      createAgent(temp.ctx, input()),
    ).resolves.toBeDefined();

    const leftovers = (await readdir(agentsDir(temp.ctx))).filter((entry) =>
      entry.startsWith(".tmp-"),
    );
    expect(leftovers).toEqual([]);
    expect(await pathExists(agentDir(temp.ctx, "demo"))).toBe(true);
  });

  it("新建时资源缺失的错误附带空 Agent 提示", async () => {
    const temp = await createTempRoot();

    await expect(
      createAgent(
        temp.ctx,
        input({ extensions: ["extensions/missing"] }),
      ),
    ).rejects.toMatchObject({
      code: "RESOURCE_NOT_FOUND",
      hint: expect.stringContaining("新建 Agent"),
    });
  });

  it("buildSettings 把扩展和技能映射为绝对路径", () => {
    const settings = buildSettings(
      makeConfig({ extensions: ["extensions/a"], skills: ["skills/b"] }),
      "/agents/demo",
    );

    expect(settings.extensions).toEqual(["/agents/demo/extensions/a"]);
    expect(settings.skills).toEqual(["/agents/demo/skills/b"]);
  });
});

describe("copyAgent", () => {
  it("复制配置和资源文件，默认名称为副本", async () => {
    const temp = await createTempRoot();
    await createAgent(temp.ctx, input({ name: "源 Agent" }));
    const sourcePath = await addSourceResources(temp.ctx, "demo");

    const copied = await copyAgent(temp.ctx, "demo", "demo-copy");
    const targetPath = agentDir(temp.ctx, "demo-copy");

    expect(copied.id).toBe("demo-copy");
    expect(copied.name).toBe("源 Agent 副本");
    expect(copied.extensions).toEqual(["extensions/tool"]);
    expect(copied.skills).toEqual(["skills/helper"]);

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

    const settings = await readSettings(targetPath);
    expect(settings.extensions).toEqual([
      join(targetPath, "extensions", "tool"),
    ]);
    expect(settings.skills).toEqual([join(targetPath, "skills", "helper")]);

    // 源文件保持原样，副本写入独立目录。
    expect(
      await readFile(
        join(sourcePath, "extensions", "tool", "index.js"),
        "utf8",
      ),
    ).toBe("export default {};\n");
    expect(await pathExists(join(sourcePath, "agent.json"))).toBe(true);
  });

  it("支持显式指定副本名称", async () => {
    const temp = await createTempRoot();
    await createAgent(temp.ctx, input({ name: "源" }));

    const copied = await copyAgent(temp.ctx, "demo", "target", "目标");
    expect(copied.name).toBe("目标");
  });

  it("拒绝复制到自身、复制到已存在的 id、以及同名副本", async () => {
    const temp = await createTempRoot();
    await createAgent(temp.ctx, input({ name: "源" }));
    await createAgent(temp.ctx, input({ id: "other" }));

    await expect(copyAgent(temp.ctx, "demo", "demo")).rejects.toMatchObject({
      code: "COPY_SAME_AGENT",
    });
    await expect(
      copyAgent(temp.ctx, "demo", "other"),
    ).rejects.toMatchObject({ code: "AGENT_EXISTS" });
    await expect(
      copyAgent(temp.ctx, "demo", "third", "源"),
    ).rejects.toMatchObject({ code: "COPY_SAME_NAME" });
  });

  it("不复制未知字段", async () => {
    const temp = await createTempRoot();
    await createAgent(temp.ctx, input());
    const loaded = await loadAgent(temp.ctx, "demo");
    await writeAgentConfig(loaded.agentPath, loaded.config, {
      ...loaded.unknownFields,
      custom: "keep-only-in-source",
    });

    await copyAgent(temp.ctx, "demo", "demo-copy");

    const copied = await loadAgent(temp.ctx, "demo-copy");
    expect(copied.unknownFields).not.toHaveProperty("custom");
    expect(
      await readFile(join(copied.agentPath, "agent.json"), "utf8"),
    ).not.toContain("keep-only-in-source");
  });

  it("拒绝复制包含符号链接的资源", async () => {
    const temp = await createTempRoot();
    await createAgent(temp.ctx, input());
    const loaded = await loadAgent(temp.ctx, "demo");
    const outside = join(temp.root, "outside.txt");
    await writeFile(outside, "secret\n");
    await symlink(outside, join(loaded.agentPath, "extensions", "link.txt"));
    await writeAgentConfig(
      loaded.agentPath,
      { ...loaded.config, extensions: ["extensions/link.txt"] },
      loaded.unknownFields,
    );

    await expect(
      copyAgent(temp.ctx, "demo", "demo-copy"),
    ).rejects.toMatchObject({ code: "COPY_SYMLINK_NOT_SUPPORTED" });
    expect(await pathExists(agentDir(temp.ctx, "demo-copy"))).toBe(false);
  });
});

describe("removeAgent", () => {
  it("把 Agent 归档到 .trash 并保留数据", async () => {
    const temp = await createTempRoot();
    await createAgent(temp.ctx, input());

    const archived = await removeAgent(temp.ctx, "demo");

    expect(archived.startsWith(trashDir(temp.ctx))).toBe(true);
    expect(archived).toMatch(/demo-\d{14}(-[0-9a-f]{4})?$/);
    expect(await pathExists(agentDir(temp.ctx, "demo"))).toBe(false);
    expect(
      await readFile(join(archived, "agent.json"), "utf8"),
    ).toContain('"demo"');
  });

  it("同一秒内重复归档不会覆盖已有归档", async () => {
    const temp = await createTempRoot();
    await mkdir(trashDir(temp.ctx), { recursive: true });

    await createAgent(temp.ctx, input());
    const first = await removeAgent(temp.ctx, "demo");

    await createAgent(temp.ctx, input());
    const second = await removeAgent(temp.ctx, "demo");

    expect(second).not.toBe(first);
    expect(await pathExists(first)).toBe(true);
    expect(await pathExists(second)).toBe(true);
  });

  it("Agent 不存在时报错", async () => {
    const temp = await createTempRoot();
    await expect(removeAgent(temp.ctx, "ghost")).rejects.toMatchObject({
      code: "AGENT_NOT_FOUND",
    });
  });
});

describe("listAgents", () => {
  it("按 id 排序并跳过非法或不完整的目录", async () => {
    const temp = await createTempRoot();
    await createAgent(temp.ctx, input({ id: "beta", name: "B" }));
    await createAgent(temp.ctx, input({ id: "alpha", name: "A" }));

    await mkdir(join(agentsDir(temp.ctx), "broken"), { recursive: true });
    await writeFile(
      join(agentsDir(temp.ctx), "broken", "agent.json"),
      "{not json",
    );
    await mkdir(join(agentsDir(temp.ctx), ".hidden"), { recursive: true });

    const agents = await listAgents(temp.ctx);

    expect(agents.map((agent) => agent.id)).toEqual([
      "direct-model",
      "alpha",
      "beta",
    ]);
    expect(agents[1]).toEqual({
      id: "alpha",
      name: "A",
      description: "",
      model: "anthropic/claude-sonnet-5",
    });
  });

  it("数据目录不存在时只返回内置 Agent", async () => {
    const temp = await createTempRoot();
    expect(await listAgents(temp.ctx)).toEqual([
      {
        id: "direct-model",
        name: "直连模型",
        description: "直接调用大模型，不加载工具、技能或系统提示词",
        icon: "💬",
        builtIn: true,
        readOnly: true,
        feature: "direct-model",
      },
    ]);
  });
});
