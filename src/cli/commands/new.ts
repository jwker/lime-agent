import { readFile } from "node:fs/promises";
import { agentDir } from "../../core/paths.js";
import { createAgent, type CreateAgentInput } from "../../core/create.js";
import {
  DEFAULT_TOOLS,
  loadAgentConfigFile,
  type AgentConfigDraft,
  type ThinkingLevel,
} from "../../core/config.js";
import type { CoreContext } from "../../core/context.js";
import { LimeError, errorMessage } from "../../core/errors.js";
import {
  listModels,
  resolveDefaultModel,
} from "../../core/model-defaults.js";
import type { NewOptions } from "../args.js";
import { writeLine } from "../output.js";
import { runWizard } from "../wizard.js";

export interface NewCommandOptions {
  isTTY?: boolean;
  wizard?: typeof runWizard;
}

export async function newCommand(
  ctx: CoreContext,
  id: string,
  options: NewOptions,
  commandOptions: NewCommandOptions = {},
): Promise<void> {
  const hasDefiningArgs = Object.values(options).some(
    (value) => value !== undefined,
  );

  let draft: AgentConfigDraft = {};
  let unknownFields: Record<string, unknown> = {};

  if (options.config !== undefined) {
    const loaded = await loadAgentConfigFile(options.config, id);
    draft = loaded.draft;
    unknownFields = loaded.unknownFields;
  }

  let promptFromFile: string | undefined;
  if (options.prompt === undefined && options.promptFile !== undefined) {
    try {
      promptFromFile = await readFile(options.promptFile, "utf8");
    } catch (error) {
      throw new LimeError(
        `读取提示词文件失败：${options.promptFile}：${errorMessage(error)}`,
        {
          code: "READ_PROMPT_FILE_FAILED",
          hint: "检查 --prompt-file 的路径和文件权限。",
          cause: error,
        },
      );
    }
  }

  if (
    options.config !== undefined &&
    draft.id !== undefined &&
    draft.id !== id
  ) {
    throw new LimeError(
      `--config 的 id "${draft.id}" 与命令行 id "${id}" 不一致。`,
      {
        code: "AGENT_ID_MISMATCH",
        hint: "删除 --config 里的 id 让它跟随命令行，或把两边改成同一个 id。",
      },
    );
  }

  if (!hasDefiningArgs && (commandOptions.isTTY ?? process.stdin.isTTY)) {
    const wizard = commandOptions.wizard ?? runWizard;
    const result = await wizard({
      input: process.stdin,
      output: process.stdout,
      isTTY: true,
      defaults: {
        name: id,
        description: "",
        model: resolveDefaultModel(),
        thinking: "medium",
        tools: [...DEFAULT_TOOLS],
      },
      listModels: (keyword?: string) =>
        listModels(keyword, { cwd: process.cwd() }),
    });

    draft = {
      ...draft,
      name: result.name,
      description: result.description,
      model: result.model,
      thinking: result.thinking,
      tools: result.tools,
      prompt: result.prompt,
    };
  }

  const merged: Record<string, unknown> = { ...draft };
  setIfDefined(merged, "name", options.name);
  setIfDefined(merged, "description", options.description);
  setIfDefined(merged, "model", options.model);
  setIfDefined(merged, "thinking", options.thinking);
  setIfDefined(merged, "tools", options.tools);
  setIfDefined(merged, "prompt", options.prompt ?? promptFromFile);

  if (merged.model === undefined) {
    throw missingCreationInput("model");
  }
  if (merged.prompt === undefined) {
    throw missingCreationInput("prompt");
  }

  const config = await createAgent(ctx, {
    ...merged,
    id,
    unknownFields,
  } as CreateAgentInput);

  writeLine(`已创建 Agent "${config.id}"：${agentDir(ctx, config.id)}`);
}

function setIfDefined(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
): void {
  if (value !== undefined) {
    target[key] = value;
  }
}

function missingCreationInput(field: "model" | "prompt"): LimeError {
  const option = field === "model" ? "--model" : "--prompt";
  return new LimeError(`创建 Agent 缺少必填参数 "${field}"。`, {
    code: "CREATE_AGENT_INPUT_MISSING",
    hint: `提供 ${option}、--prompt-file 或 --config；交互终端下不带参数运行 lime new <id> 可启动向导。`,
  });
}
