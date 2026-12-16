import { join } from "node:path";
import type {
  DefaultResourceLoader,
  ExtensionFactory,
  InlineExtension,
  ModelRuntime,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import type { AgentConfig, ThinkingLevel } from "../config.js";
import type { CoreContext } from "../context.js";
import { LimeError, errorMessage } from "../errors.js";
import { resolveRunContext, type ResolvedRunContext } from "../run-context.js";
import {
  resolvePiLaunchConfig,
  resolveUserPiDir,
} from "../runtime/launch-config.js";
import { loadPiSdk } from "./pi-sdk.js";

export const SDK_BUILTIN_EXTENSION_NAMES = [
  "codemode",
  "tool-search",
  "mcp",
] as const;

export type SdkBuiltinExtensionName =
  (typeof SDK_BUILTIN_EXTENSION_NAMES)[number];

type SdkModel = NonNullable<ReturnType<ModelRuntime["getModel"]>>;

export interface ResolveSdkSessionConfigInput {
  ctx: CoreContext;
  config: AgentConfig;
  runContext: ResolvedRunContext;
  userConfigDir?: string;
  env?: NodeJS.ProcessEnv;
}

export interface SdkSessionConfig {
  cwd: string;
  sessionDir: string;
  userConfigDir: string;
  projectTrust: "ignore";
  modelReference: string;
  provider: string;
  modelId: string;
  model: SdkModel;
  thinking: ThinkingLevel;
  tools: string[];
  noTools?: "all" | "builtin";
  systemPrompt?: string;
  appendSystemPrompts: string[];
  extensionPaths: string[];
  skillPaths: string[];
  builtinExtensions: readonly SdkBuiltinExtensionName[];
  modelRuntime: ModelRuntime;
  settingsManager: SettingsManager;
  resourceLoader: DefaultResourceLoader;
}

export async function resolveSdkSessionConfig(
  input: ResolveSdkSessionConfigInput,
): Promise<SdkSessionConfig> {
  const userConfigDir =
    input.userConfigDir ??
    resolveUserPiDir(input.env ?? process.env);

  const runContext = input.runContext.isWorkspace
    ? { ...input.runContext, projectTrust: "ignore" as const }
    : await resolveRunContext(input.ctx, input.config.id);

  const launchConfig = await resolvePiLaunchConfig({
    ctx: input.ctx,
    agent: input.config,
    runContext,
    userConfigDir,
  });

  const sdk = await loadPiSdk();
  const modelRuntime = await sdk.ModelRuntime.create({
    authPath: join(userConfigDir, "auth.json"),
    modelsPath: join(userConfigDir, "models.json"),
    allowModelNetwork: false,
  });

  const model = modelRuntime.getModel(
    launchConfig.model.provider,
    launchConfig.model.modelId,
  );
  if (model === undefined) {
    throw new LimeError(`模型不存在：${launchConfig.model.model}。`, {
      code: "MODEL_NOT_FOUND",
      hint: "检查 Agent 的 model 配置，以及用户配置 models.json 中的模型定义。",
    });
  }

  let auth;
  try {
    auth = await modelRuntime.getAuth(model);
  } catch (error) {
    throw modelCredentialsMissingError(
      `读取模型凭据失败：${launchConfig.model.model}：${errorMessage(error)}`,
      "检查用户配置中的 auth.json、models.json 和对应提供商的环境变量。",
      error,
    );
  }
  if (auth === undefined) {
    throw modelCredentialsMissingError(
      `模型缺少可用凭据：${launchConfig.model.model}。`,
      "使用 pi 登录对应提供商，或配置该提供商的环境变量、auth.json 或 models.json。",
    );
  }

  const settingsManager = sdk.SettingsManager.create(
    launchConfig.cwd,
    userConfigDir,
    { projectTrusted: false },
  );

  const createBuiltinFactory: Record<
    SdkBuiltinExtensionName,
    () => ExtensionFactory
  > = {
    codemode: () => sdk.createCodemodeExtension(),
    "tool-search": () => sdk.createToolSearchExtension(),
    mcp: () => sdk.createMcpExtension(),
  };
  const extensionFactories: InlineExtension[] =
    SDK_BUILTIN_EXTENSION_NAMES.map((name) => ({
      name,
      factory: createBuiltinFactory[name](),
      replaceable: true,
      builtin: true,
    }));

  const resourceLoader = new sdk.DefaultResourceLoader({
    cwd: launchConfig.cwd,
    agentDir: userConfigDir,
    settingsManager,
    additionalExtensionPaths: launchConfig.resources.extensions,
    additionalSkillPaths: launchConfig.resources.skills,
    extensionFactories,
    systemPrompt: launchConfig.prompts.systemPrompt ?? "",
    appendSystemPrompt: launchConfig.prompts.appendSystemPrompts,
  });
  await resourceLoader.reload();

  return {
    cwd: launchConfig.cwd,
    sessionDir: launchConfig.sessionDir,
    userConfigDir,
    projectTrust: "ignore",
    modelReference: launchConfig.model.model,
    provider: launchConfig.model.provider,
    modelId: launchConfig.model.modelId,
    model,
    thinking: input.config.thinking,
    tools: launchConfig.tools.tools,
    ...(launchConfig.tools.noTools ? { noTools: "all" as const } : {}),
    ...(launchConfig.prompts.systemPrompt === undefined
      ? {}
      : { systemPrompt: launchConfig.prompts.systemPrompt }),
    appendSystemPrompts: launchConfig.prompts.appendSystemPrompts,
    extensionPaths: launchConfig.resources.extensions,
    skillPaths: launchConfig.resources.skills,
    builtinExtensions: SDK_BUILTIN_EXTENSION_NAMES,
    modelRuntime,
    settingsManager,
    resourceLoader,
  };
}

function modelCredentialsMissingError(
  message: string,
  hint: string,
  cause?: unknown,
): LimeError {
  return new LimeError(message, {
    code: "MODEL_CREDENTIALS_MISSING",
    hint,
    ...(cause === undefined ? {} : { cause }),
  });
}
