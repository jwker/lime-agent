import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newCommand } from "../src/cli/commands/new.js";
import type { WizardResult } from "../src/cli/wizard.js";
import { loadAgent } from "@lime/core";
import { createTempRoot, makeDraft } from "./helpers.js";

async function writeConfig(
  root: string,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const path = join(root, "agent.json");
  await writeFile(
    path,
    JSON.stringify(makeDraft(overrides), null, 2),
    "utf8",
  );
  return path;
}

const WIZARD_RESULT: WizardResult = {
  name: "向导名称",
  description: "向导描述",
  model: "openai/gpt-5",
  thinking: "low",
  tools: ["read"],
  prompt: "向导提示词",
};

describe("newCommand", () => {
  it("用 --config 提供配置并保留未知字段", async () => {
    const temp = await createTempRoot();
    const configPath = await writeConfig(temp.root, { custom: "kept" });

    await newCommand(
      temp.ctx,
      "demo",
      { config: configPath },
      { isTTY: false },
    );

    const loaded = await loadAgent(temp.ctx, "demo");
    expect(loaded.config.name).toBe("Demo");
    expect(loaded.config.model).toBe("anthropic/claude-sonnet-5");
    expect(loaded.unknownFields).toEqual({ custom: "kept" });
  });

  it("--config 提供的 icon 被校验并保存，不产生未知字段警告", async () => {
    const temp = await createTempRoot();
    const configPath = await writeConfig(temp.root, { icon: " 🦊 " });

    await newCommand(
      temp.ctx,
      "demo",
      { config: configPath },
      { isTTY: false },
    );

    const loaded = await loadAgent(temp.ctx, "demo");
    expect(loaded.config.icon).toBe("🦊");
    expect(loaded.unknownFields).toEqual({});
    expect(loaded.warnings).toEqual([]);
    const saved = JSON.parse(
      await readFile(join(temp.ctx.root, "agents", "demo", "agent.json"), "utf8"),
    ) as Record<string, unknown>;
    expect(saved.icon).toBe("🦊");
  });

  it("--config 提供的 icon 非法时报错并指向 icon", async () => {
    const temp = await createTempRoot();
    const configPath = await writeConfig(temp.root, { icon: "🦊🦊" });

    await expect(
      newCommand(temp.ctx, "demo", { config: configPath }, { isTTY: false }),
    ).rejects.toThrow(/icon/);
  });

  it("CLI 参数覆盖配置里的同名值", async () => {
    const temp = await createTempRoot();
    const configPath = await writeConfig(temp.root);

    await newCommand(
      temp.ctx,
      "demo",
      {
        config: configPath,
        name: "命令行名称",
        model: "openai/gpt-5",
        prompt: "命令行提示词",
      },
      { isTTY: false },
    );

    const loaded = await loadAgent(temp.ctx, "demo");
    expect(loaded.config.name).toBe("命令行名称");
    expect(loaded.config.model).toBe("openai/gpt-5");
    expect(loaded.config.prompt).toBe("命令行提示词");
  });

  it("--prompt-file 覆盖配置里的提示词", async () => {
    const temp = await createTempRoot();
    const configPath = await writeConfig(temp.root);
    const promptPath = join(temp.root, "prompt.md");
    await writeFile(promptPath, "来自文件\n", "utf8");

    await newCommand(
      temp.ctx,
      "demo",
      { config: configPath, promptFile: promptPath },
      { isTTY: false },
    );

    const loaded = await loadAgent(temp.ctx, "demo");
    expect(loaded.config.prompt).toBe("来自文件\n");
  });

  it("配置里的 id 与命令行 id 不一致时报错", async () => {
    const temp = await createTempRoot();
    const configPath = await writeConfig(temp.root, { id: "other" });

    await expect(
      newCommand(temp.ctx, "demo", { config: configPath }, { isTTY: false }),
    ).rejects.toMatchObject({ code: "AGENT_ID_MISMATCH" });
  });

  it("非交互环境缺少必填字段时报错", async () => {
    const temp = await createTempRoot();

    await expect(
      newCommand(temp.ctx, "demo", {}, { isTTY: false }),
    ).rejects.toMatchObject({ code: "CREATE_AGENT_INPUT_MISSING" });
  });

  it("交互终端不带参数时启动向导并采用向导结果", async () => {
    const temp = await createTempRoot();
    let defaultsName: string | undefined;

    await newCommand(
      temp.ctx,
      "demo",
      {},
      {
        isTTY: true,
        wizard: async (options) => {
          defaultsName = options.defaults.name;
          return WIZARD_RESULT;
        },
      },
    );

    const loaded = await loadAgent(temp.ctx, "demo");
    expect(defaultsName).toBe("demo");
    expect(loaded.config).toMatchObject({
      name: "向导名称",
      description: "向导描述",
      model: "openai/gpt-5",
      thinking: "low",
      tools: ["read"],
      prompt: "向导提示词",
    });
  });
});
