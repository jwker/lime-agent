import { createInterface } from "node:readline";
import {
  DEFAULT_TOOLS,
  THINKING_LEVELS,
  splitModel,
  type ThinkingLevel,
} from "../core/config.js";
import { LimeError, errorMessage } from "../core/errors.js";
import type { ListModelsResult } from "../core/model-defaults.js";

export interface WizardDefaults {
  name: string;
  description: string;
  model?: string;
  thinking: ThinkingLevel;
  tools: string[];
}

export interface WizardResult {
  name: string;
  description: string;
  model: string;
  thinking: ThinkingLevel;
  tools: string[];
  prompt: string;
}

export interface WizardOptions {
  input: NodeJS.ReadableStream;
  output: NodeJS.WritableStream;
  isTTY: boolean;
  defaults: WizardDefaults;
  listModels: (keyword?: string) => Promise<ListModelsResult>;
}

export async function runWizard(options: WizardOptions): Promise<WizardResult> {
  const rl = createInterface({
    input: options.input,
    output: options.output,
    terminal: options.isTTY,
  });
  const lines = rl[Symbol.asyncIterator]();

  const ask = async (prompt: string): Promise<string> => {
    options.output.write(prompt);
    const next = await lines.next();
    if (next.done) {
      throw new LimeError("向导输入已结束，Agent 未创建。", {
        code: "WIZARD_INPUT_ENDED",
        hint: "重新运行 lime new <id>，或改用命令行参数创建。",
      });
    }
    return next.value;
  };

  const warn = (message: string): void => {
    options.output.write(`警告：${message}\n`);
  };

  const askWithDefault = async (
    label: string,
    defaultValue: string,
  ): Promise<string> => {
    const value = (await ask(`${label} [${defaultValue}]: `)).trim();
    return value.length === 0 ? defaultValue : value;
  };

  const askRequired = async (label: string): Promise<string> => {
    while (true) {
      const value = (await ask(`${label} []: `)).trim();
      if (value.length > 0) {
        return value;
      }
      warn(`${label}不能为空，请重新输入。`);
    }
  };

  try {
    const name = await askWithDefault("名称", options.defaults.name);
    const description = await askWithDefault(
      "描述",
      options.defaults.description,
    );
    const model = await askModel(ask, warn, options);
    const thinking = await askThinking(ask, warn, options.defaults.thinking);
    const tools = await askTools(ask, warn, options.defaults.tools);
    const prompt = await askRequired("提示词");

    return { name, description, model, thinking, tools, prompt };
  } finally {
    rl.close();
  }
}

async function askModel(
  ask: (prompt: string) => Promise<string>,
  warn: (message: string) => void,
  options: WizardOptions,
): Promise<string> {
  const defaultValue = options.defaults.model ?? "";

  while (true) {
    const value = (await ask(`模型 [${defaultValue}]: `)).trim();

    if (value.length === 0) {
      if (defaultValue.length > 0) {
        return defaultValue;
      }
      warn("没有默认模型，请输入 provider/modelId，或输入 ? 列出模型。");
      continue;
    }

    if (value === "?") {
      await printModels(undefined, warn, options);
      continue;
    }

    if (!value.includes("/")) {
      await printModels(value, warn, options);
      continue;
    }

    try {
      splitModel(value);
      return value;
    } catch (error) {
      warn(errorMessage(error));
    }
  }
}

async function printModels(
  keyword: string | undefined,
  warn: (message: string) => void,
  options: WizardOptions,
): Promise<void> {
  const result = await options.listModels(keyword);
  if (!result.ok) {
    warn(result.message);
    return;
  }

  options.output.write(result.output);
  if (!result.output.endsWith("\n")) {
    options.output.write("\n");
  }
}

async function askThinking(
  ask: (prompt: string) => Promise<string>,
  warn: (message: string) => void,
  defaultValue: ThinkingLevel,
): Promise<ThinkingLevel> {
  while (true) {
    const value = (await ask(`推理强度 [${defaultValue}]: `)).trim();
    if (value.length === 0) {
      return defaultValue;
    }
    if (isThinkingLevel(value)) {
      return value;
    }
    warn(`推理强度必须是：${THINKING_LEVELS.join("、")}。`);
  }
}

async function askTools(
  ask: (prompt: string) => Promise<string>,
  warn: (message: string) => void,
  defaultTools: string[],
): Promise<string[]> {
  while (true) {
    const value = (
      await ask(`工具（逗号分隔） [${(defaultTools.length > 0 ? defaultTools : DEFAULT_TOOLS).join(",")}]: `)
    ).trim();

    if (value.length === 0) {
      return defaultTools.length > 0 ? [...defaultTools] : [...DEFAULT_TOOLS];
    }

    const tools = value.split(",").map((tool) => tool.trim());
    if (tools.some((tool) => tool.length === 0)) {
      warn("工具名不能为空，请重新输入。");
      continue;
    }
    return tools;
  }
}

function isThinkingLevel(value: string): value is ThinkingLevel {
  return (THINKING_LEVELS as readonly string[]).includes(value);
}
