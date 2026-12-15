import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  listModels,
  resolveDefaultModel,
} from "../src/core/model-defaults.js";
import { createTempRoot } from "./helpers.js";

describe("resolveDefaultModel", () => {
  it("优先使用合法的 LIME_DEFAULT_MODEL", () => {
    expect(
      resolveDefaultModel({ LIME_DEFAULT_MODEL: "openai/gpt-5" }),
    ).toBe("openai/gpt-5");
    expect(
      resolveDefaultModel({ LIME_DEFAULT_MODEL: "  openai/gpt-5  " }),
    ).toBe("openai/gpt-5");
  });

  it("LIME_DEFAULT_MODEL 非法时回退到 pi 用户设置", async () => {
    const temp = await createTempRoot();
    await mkdir(temp.root, { recursive: true });
    await writeFile(
      join(temp.root, "settings.json"),
      JSON.stringify({
        defaultProvider: "anthropic",
        defaultModel: "claude-sonnet-5",
      }),
    );

    expect(
      resolveDefaultModel({
        LIME_DEFAULT_MODEL: "没有斜杠",
        PI_CODING_AGENT_DIR: temp.root,
      }),
    ).toBe("anthropic/claude-sonnet-5");
  });

  it("pi 设置中的 provider 和 model 必须成对且非空", async () => {
    const temp = await createTempRoot();
    await writeFile(
      join(temp.root, "settings.json"),
      JSON.stringify({ defaultModel: "claude-sonnet-5" }),
    );

    expect(
      resolveDefaultModel({ PI_CODING_AGENT_DIR: temp.root }),
    ).toBeUndefined();
  });

  it("pi 设置文件缺失或解析失败时返回 undefined", async () => {
    const temp = await createTempRoot();

    expect(
      resolveDefaultModel({ PI_CODING_AGENT_DIR: temp.root }),
    ).toBeUndefined();

    await writeFile(join(temp.root, "settings.json"), "{bad json");
    expect(
      resolveDefaultModel({ PI_CODING_AGENT_DIR: temp.root }),
    ).toBeUndefined();
  });

  it("组合 pi 设置并校验模型格式", async () => {
    const temp = await createTempRoot();
    await writeFile(
      join(temp.root, "settings.json"),
      JSON.stringify({
        defaultProvider: " openrouter ",
        defaultModel: "anthropic/claude-sonnet-5",
      }),
    );

    expect(
      resolveDefaultModel({ PI_CODING_AGENT_DIR: temp.root }),
    ).toBe("openrouter/anthropic/claude-sonnet-5");
  });
});

describe("listModels", () => {
  it("原样返回 pi 的输出并传递关键字", async () => {
    const temp = await createTempRoot();
    const bin = await writeFakePi(
      temp.root,
      'printf \'%s\\n\' "$*"',
    );

    const result = await listModels("claude", {
      cwd: temp.root,
      env: fakeEnv(bin),
    });

    expect(result).toEqual({
      ok: true,
      output: "--list-models claude\n",
    });
  });

  it("pi 失败时返回错误信息", async () => {
    const temp = await createTempRoot();
    const bin = await writeFakePi(
      temp.root,
      'echo "boom" >&2\nexit 3',
    );

    const result = await listModels(undefined, {
      cwd: temp.root,
      env: fakeEnv(bin),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("boom");
    }
  });

  it("pi 没有输出时返回失败", async () => {
    const temp = await createTempRoot();
    const bin = await writeFakePi(temp.root, "exit 0");

    const result = await listModels(undefined, {
      cwd: temp.root,
      env: fakeEnv(bin),
    });

    expect(result).toEqual({
      ok: false,
      message: "pi --list-models 没有输出任何模型。",
    });
  });

  it("pi 不在 PATH 中时返回未安装提示", async () => {
    const temp = await createTempRoot();
    const emptyBin = join(temp.root, "empty-bin");
    await mkdir(emptyBin);

    const result = await listModels(undefined, {
      cwd: temp.root,
      env: fakeEnv(emptyBin),
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.message).toContain("未安装");
    }
  });
});

async function writeFakePi(root: string, body: string): Promise<string> {
  const bin = join(root, "bin");
  await mkdir(bin, { recursive: true });
  const path = join(bin, "pi");
  await writeFile(path, `#!/bin/sh\n${body}\n`, "utf8");
  await chmod(path, 0o755);
  return bin;
}

function fakeEnv(bin: string): NodeJS.ProcessEnv {
  return { ...process.env, PATH: bin };
}
