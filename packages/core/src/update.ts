import {
  builtInAgentReadOnlyError,
  isBuiltInAgentId,
} from "./builtin-agents.js";
import type { CoreContext } from "./context.js";
import {
  assertResourcePaths,
  loadAgent,
  validateAgentConfig,
  writeAgentConfig,
  type AgentConfig,
  type AgentConfigDraft,
  type AgentKind,
  type AgentRuntimeKind,
  type LoadedAgent,
  type PromptMode,
  type ThinkingLevel,
} from "./config.js";
import { LimeError, errorMessage, isLimeError } from "./errors.js";
import { syncAgent } from "./sync.js";

export interface UpdateAgentInput {
  id?: string;
  name?: string;
  description?: string;
  icon?: string;
  model?: string;
  thinking?: ThinkingLevel;
  tools?: string[];
  prompt?: string;
  promptMode?: PromptMode;
  extensions?: string[];
  skills?: string[];
  kind?: AgentKind;
  runtime?: AgentRuntimeKind;
  inputSchema?: object | null;
  outputSchema?: object | null;
}

export interface UpdateAgentSyncError {
  code: string;
  message: string;
  hint?: string;
}

export interface UpdateAgentResult {
  agent: LoadedAgent;
  syncError?: UpdateAgentSyncError;
}

function mergeConfig(
  current: AgentConfig,
  input: UpdateAgentInput,
): AgentConfigDraft {
  const draft: AgentConfigDraft = { ...current };

  if (input.name !== undefined) draft.name = input.name;
  if (input.description !== undefined) draft.description = input.description;
  if (input.icon !== undefined) draft.icon = input.icon;
  if (input.model !== undefined) draft.model = input.model;
  if (input.thinking !== undefined) draft.thinking = input.thinking;
  if (input.tools !== undefined) draft.tools = [...input.tools];
  if (input.prompt !== undefined) draft.prompt = input.prompt;
  if (input.promptMode !== undefined) draft.promptMode = input.promptMode;
  if (input.extensions !== undefined) draft.extensions = [...input.extensions];
  if (input.skills !== undefined) draft.skills = [...input.skills];
  if (input.kind !== undefined) draft.kind = input.kind;
  if (input.runtime !== undefined) draft.runtime = input.runtime;

  if (input.inputSchema !== undefined) {
    if (input.inputSchema === null) {
      delete draft.inputSchema;
    } else {
      draft.inputSchema = input.inputSchema;
    }
  }
  if (input.outputSchema !== undefined) {
    if (input.outputSchema === null) {
      delete draft.outputSchema;
    } else {
      draft.outputSchema = input.outputSchema;
    }
  }

  return draft;
}

function normalizeSyncError(error: unknown): UpdateAgentSyncError {
  if (isLimeError(error)) {
    return {
      code: error.code,
      message: error.message,
      ...(error.hint === undefined ? {} : { hint: error.hint }),
    };
  }
  return {
    code: "SYNC_AGENT_FAILED",
    message: `同步 Agent 配置失败：${errorMessage(error)}`,
  };
}

export async function updateAgent(
  ctx: CoreContext,
  id: string,
  input: UpdateAgentInput,
): Promise<UpdateAgentResult> {
  if (isBuiltInAgentId(id)) {
    throw builtInAgentReadOnlyError(id);
  }
  const loaded = await loadAgent(ctx, id);

  if (input.id !== undefined && input.id !== id) {
    throw new LimeError(
      `请求中的 id "${input.id}" 与 Agent 路径 id "${id}" 不一致。`,
      {
        code: "AGENT_ID_MISMATCH",
        hint: "id 不可修改，请确保请求体中的 id 与路径参数一致或省略。",
      },
    );
  }

  const { config } = validateAgentConfig(
    mergeConfig(loaded.config, input),
    { expectedId: id, agentPath: loaded.agentPath },
    loaded.unknownFields,
  );

  await assertResourcePaths(loaded.agentPath, config);
  await writeAgentConfig(loaded.agentPath, config, loaded.unknownFields);

  let syncError: UpdateAgentSyncError | undefined;
  try {
    await syncAgent(ctx, id);
  } catch (error) {
    syncError = normalizeSyncError(error);
  }

  const agent = await loadAgent(ctx, id);
  return syncError === undefined ? { agent } : { agent, syncError };
}
