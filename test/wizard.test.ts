import { Readable, Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import type { ListModelsResult } from "../src/core/model-defaults.js";
import {
  runWizard,
  type WizardDefaults,
  type WizardResult,
} from "../src/cli/wizard.js";

const DEFAULTS: WizardDefaults = {
  name: "Demo",
  description: "",
  model: "anthropic/claude-sonnet-5",
  thinking: "medium",
  tools: ["read", "bash"],
};

interface RunOutput {
  result: WizardResult;
  output: string;
  keywords: Array<string | undefined>;
}

async function run(
  lines: string[],
  options: {
    defaults?: Partial<WizardDefaults>;
    listModels?: (keyword?: string) => Promise<ListModelsResult>;
  } = {},
): Promise<RunOutput> {
  let output = "";
  const keywords: Array<string | undefined> = [];
  const sink = new Writable({
    write(chunk, _encoding, callback) {
      output += chunk.toString();
      callback();
    },
  });

  const result = await runWizard({
    input: Readable.from(lines.map((line) => `${line}\n`)),
    output: sink,
    isTTY: false,
    defaults: { ...DEFAULTS, ...options.defaults },
    listModels: async (keyword) => {
      keywords.push(keyword);
      if (options.listModels !== undefined) {
        return options.listModels(keyword);
      }
      return { ok: true, output: "provider/model-a\nprovider/model-b\n" };
    },
  });

  return { result, output, keywords };
}

describe("runWizard", () => {
  it("直接回车接受全部默认值", async () => {
    const { result, output } = await run(["", "", "", "", "", "完成任务"]);

    expect(result).toEqual({
      name: "Demo",
      description: "",
      model: "anthropic/claude-sonnet-5",
      thinking: "medium",
      tools: ["read", "bash"],
      prompt: "完成任务",
    });
    expect(output).toContain("名称 [Demo]: ");
    expect(output).toContain("模型 [anthropic/claude-sonnet-5]: ");
  });

  it("必填提示词为空时重新询问", async () => {
    const { result, output } = await run([
      "N",
      "",
      "",
      "",
      "",
      "",
      "真实提示词",
    ]);

    expect(result.prompt).toBe("真实提示词");
    expect(output).toContain("提示词不能为空");
  });

  it("输入 ? 列出全部模型", async () => {
    const { result, output, keywords } = await run([
      "",
      "",
      "?",
      "openai/gpt-5",
      "",
      "",
      "hi",
    ]);

    expect(keywords).toEqual([undefined]);
    expect(output).toContain("provider/model-a");
    expect(result.model).toBe("openai/gpt-5");
  });

  it("不含斜杠的输入按关键字搜索模型", async () => {
    const { result, keywords } = await run([
      "",
      "",
      "claude",
      "anthropic/claude-sonnet-5",
      "",
      "",
      "hi",
    ]);

    expect(keywords).toEqual(["claude"]);
    expect(result.model).toBe("anthropic/claude-sonnet-5");
  });

  it("模型列表获取失败时给出警告并继续询问", async () => {
    const { result, output } = await run(
      ["", "", "?", "openai/gpt-5", "", "", "hi"],
      {
        listModels: async () => ({ ok: false, message: "pi 调用失败" }),
      },
    );

    expect(output).toContain("警告：pi 调用失败");
    expect(result.model).toBe("openai/gpt-5");
  });

  it("推理强度非法时重新询问", async () => {
    const { result, output } = await run([
      "",
      "",
      "",
      "extreme",
      "high",
      "",
      "hi",
    ]);

    expect(result.thinking).toBe("high");
    expect(output).toContain("推理强度必须是");
  });

  it("工具输入按逗号拆分并去除空白", async () => {
    const { result } = await run(["", "", "", "", " read, bash ", "hi"]);

    expect(result.tools).toEqual(["read", "bash"]);
  });

  it("没有默认模型时要求输入或列出模型", async () => {
    const { result, output } = await run(
      ["", "", "", "openai/gpt-5", "", "", "hi"],
      { defaults: { model: undefined } },
    );

    expect(result.model).toBe("openai/gpt-5");
    expect(output).toContain("没有默认模型");
  });

  it("输入提前结束时抛出 WIZARD_INPUT_ENDED", async () => {
    await expect(run([])).rejects.toMatchObject({
      code: "WIZARD_INPUT_ENDED",
    });
  });
});
