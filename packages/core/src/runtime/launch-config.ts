import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { type PromptMode, splitModel } from "../config.js";
import type { CoreContext } from "../context.js";
import { LimeError, errorMessage } from "../errors.js";
import { agentDir } from "../paths.js";
import type { ResolvedRunContext } from "../run-context.js";
import { piDir } from "../sync.js";
import type { AgentSpec, ProjectTrust } from "./types.js";

export type LaunchConfigAgent = Pick<
  AgentSpec,
  | "id"
  | "model"
  | "thinking"
  | "tools"
  | "promptMode"
  | "extensions"
  | "skills"
>;

export interface LaunchModelConfig<TThinking extends string = string> {
  model: string;
  provider: string;
  modelId: string;
  thinking: TThinking;
}

export function resolveLaunchModel<TThinking extends string>(input: {
  model: string;
  thinking: TThinking;
}): LaunchModelConfig<TThinking> {
  const { provider, modelId } = splitModel(input.model);
  return {
    model: input.model,
    provider,
    modelId,
    thinking: input.thinking,
  };
}

export interface LaunchToolsConfig {
  tools: string[];
  noTools: boolean;
}

export function resolveLaunchTools(
  tools: readonly string[],
): LaunchToolsConfig {
  return {
    tools: [...tools],
    noTools: tools.length === 0,
  };
}

export interface PromptLayerPaths {
  agentSystemPrompt: string;
  agentAppendSystemPrompt: string;
  userSystemPrompt: string;
  userAppendSystemPrompt: string;
  projectSystemPrompt: string;
  projectAppendSystemPrompt: string;
}

export function resolveUserPiDir(env: NodeJS.ProcessEnv): string {
  const configured = env.PI_CODING_AGENT_DIR?.trim();
  if (configured !== undefined && configured.length > 0) {
    return configured;
  }
  return join(homedir(), ".pi", "agent");
}

export function resolvePromptLayerPaths(input: {
  ctx: CoreContext;
  agentId: string;
  runContext: ResolvedRunContext;
  userConfigDir: string;
}): PromptLayerPaths {
  const agentPiDir = piDir(input.ctx, input.agentId);
  const projectPiDir = join(input.runContext.workingDirectory, ".pi");

  return {
    agentSystemPrompt: join(agentPiDir, "SYSTEM.md"),
    agentAppendSystemPrompt: join(agentPiDir, "APPEND_SYSTEM.md"),
    userSystemPrompt: join(input.userConfigDir, "SYSTEM.md"),
    userAppendSystemPrompt: join(input.userConfigDir, "APPEND_SYSTEM.md"),
    projectSystemPrompt: join(projectPiDir, "SYSTEM.md"),
    projectAppendSystemPrompt: join(projectPiDir, "APPEND_SYSTEM.md"),
  };
}

export interface ResolvedPromptLayers {
  systemPrompt?: string;
  appendSystemPrompts: string[];
}

export async function resolvePromptLayers(input: {
  ctx: CoreContext;
  agentId: string;
  promptMode: PromptMode;
  runContext: ResolvedRunContext;
  userConfigDir: string;
}): Promise<ResolvedPromptLayers> {
  const checkFile = isPromptFile;
  const paths = resolvePromptLayerPaths(input);
  const projectTrusted = input.runContext.projectTrust === "approve";
  const agentPromptFile =
    input.promptMode === "replace"
      ? paths.agentSystemPrompt
      : paths.agentAppendSystemPrompt;

  let systemPrompt: string | undefined;
  if (input.promptMode === "replace" && (await checkFile(agentPromptFile))) {
    systemPrompt = agentPromptFile;
  } else if (projectTrusted && (await checkFile(paths.projectSystemPrompt))) {
    systemPrompt = paths.projectSystemPrompt;
  } else if (await checkFile(paths.userSystemPrompt)) {
    systemPrompt = paths.userSystemPrompt;
  }

  const appendSystemPrompts: string[] = [];
  if (await checkFile(paths.userAppendSystemPrompt)) {
    appendSystemPrompts.push(paths.userAppendSystemPrompt);
  }
  if (projectTrusted && (await checkFile(paths.projectAppendSystemPrompt))) {
    appendSystemPrompts.push(paths.projectAppendSystemPrompt);
  }
  if (input.promptMode === "append" && (await checkFile(agentPromptFile))) {
    appendSystemPrompts.push(agentPromptFile);
  }

  return {
    ...(systemPrompt === undefined ? {} : { systemPrompt }),
    appendSystemPrompts,
  };
}

export interface LaunchResourcePaths {
  extensions: string[];
  skills: string[];
}

export function resolveLaunchResourcePaths(input: {
  ctx: CoreContext;
  agentId: string;
  extensions: readonly string[];
  skills: readonly string[];
}): LaunchResourcePaths {
  const agentPath = agentDir(input.ctx, input.agentId);
  return {
    extensions: input.extensions.map((entry) => resolve(agentPath, entry)),
    skills: input.skills.map((entry) => resolve(agentPath, entry)),
  };
}

export interface PiLaunchConfig {
  cwd: string;
  sessionDir: string;
  projectTrust: ProjectTrust;
  model: LaunchModelConfig;
  tools: LaunchToolsConfig;
  resources: LaunchResourcePaths;
  prompts: ResolvedPromptLayers;
}

export async function resolvePiLaunchConfig(input: {
  ctx: CoreContext;
  agent: LaunchConfigAgent;
  runContext: ResolvedRunContext;
  userConfigDir: string;
}): Promise<PiLaunchConfig> {
  const model = resolveLaunchModel({
    model: input.agent.model,
    thinking: input.agent.thinking,
  });
  const tools = resolveLaunchTools(input.agent.tools);
  const resources = resolveLaunchResourcePaths({
    ctx: input.ctx,
    agentId: input.agent.id,
    extensions: input.agent.extensions,
    skills: input.agent.skills,
  });
  const prompts = await resolvePromptLayers({
    ctx: input.ctx,
    agentId: input.agent.id,
    promptMode: input.agent.promptMode,
    runContext: input.runContext,
    userConfigDir: input.userConfigDir,
  });

  return {
    cwd: input.runContext.workingDirectory,
    sessionDir: input.runContext.sessionDir,
    projectTrust: input.runContext.projectTrust,
    model,
    tools,
    resources,
    prompts,
  };
}

async function isPromptFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch (error) {
    if (isErrno(error, "ENOENT") || isErrno(error, "ENOTDIR")) {
      return false;
    }
    throw new LimeError(`读取提示词文件失败：${path}：${errorMessage(error)}`, {
      code: "READ_PROMPT_FAILED",
      hint: "检查提示词路径和文件权限。",
      cause: error,
    });
  }
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}
