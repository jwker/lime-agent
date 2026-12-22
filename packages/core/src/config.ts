import { randomUUID } from "node:crypto";
import { readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import {
  builtInAgentIdReservedError,
  builtInAgentNoConfigError,
  isBuiltInAgentId,
  type BuiltInAgentFeature,
} from "./builtin-agents.js";
import type { CoreContext } from "./context.js";
import { LimeError, errorMessage, isLimeError } from "./errors.js";
import { agentDir, isInside } from "./paths.js";

export type AgentKind = "conversational" | "tool" | "program";
export type AgentRuntimeKind = "pi-cli" | "pi-sdk" | "command" | "http";
export type ThinkingLevel =
  | "off"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max";
export type PromptMode = "append" | "replace";

export interface AgentConfig {
  id: string;
  name: string;
  description: string;
  icon?: string;
  model: string;
  thinking: ThinkingLevel;
  tools: string[];
  prompt: string;
  promptMode: PromptMode;
  extensions: string[];
  skills: string[];
  kind: AgentKind;
  runtime: AgentRuntimeKind;
  inputSchema?: object;
  outputSchema?: object;
}

export interface AgentConfigDraft {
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
  inputSchema?: object;
  outputSchema?: object;
}

export interface LoadedAgent {
  config: AgentConfig;
  unknownFields: Record<string, unknown>;
  warnings: string[];
  agentPath: string;
}

export interface AgentSummary {
  id: string;
  name: string;
  description: string;
  model?: string;
  icon?: string;
  builtIn?: boolean;
  readOnly?: boolean;
  feature?: BuiltInAgentFeature;
}

export const AGENT_ID_RE = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;

export const RESERVED_SUBCOMMANDS: readonly string[] = [
  "new",
  "copy",
  "agents",
  "show",
  "edit",
  "sync",
  "remove",
  "serve",
];

export const THINKING_LEVELS = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export const DEFAULT_TOOLS: readonly string[] = [
  "read",
  "bash",
  "edit",
  "write",
  "grep",
  "find",
  "ls",
];

export const BUILTIN_TOOLS: readonly string[] = [
  "read",
  "bash",
  "powershell",
  "edit",
  "write",
  "grep",
  "find",
  "ls",
  "codemode",
  "tool_search",
];

export const AGENT_KINDS: readonly AgentKind[] = [
  "conversational",
  "tool",
  "program",
];
export const AGENT_RUNTIME_KINDS: readonly AgentRuntimeKind[] = [
  "pi-cli",
  "pi-sdk",
  "command",
  "http",
];
export const PROMPT_MODES: readonly PromptMode[] = ["append", "replace"];

const KNOWN_FIELDS = new Set<string>([
  "id",
  "name",
  "description",
  "icon",
  "model",
  "thinking",
  "tools",
  "prompt",
  "promptMode",
  "extensions",
  "skills",
  "kind",
  "runtime",
  "inputSchema",
  "outputSchema",
]);

const PROTECTED_FIELDS = new Set<string>([
  "__proto__",
  "constructor",
  "prototype",
]);

export interface ValidateAgentConfigOptions {
  expectedId?: string;
  agentPath?: string;
}

export function validateAgentId(id: unknown): void {
  if (typeof id !== "string" || id.length === 0) {
    throw new LimeError("Agent id 不能为空。", {
      code: "INVALID_AGENT_ID",
      hint: "id 只能使用小写字母、数字和连字符，且首尾必须是字母或数字。",
    });
  }

  if (!AGENT_ID_RE.test(id)) {
    throw new LimeError(`Agent id "${id}" 格式非法。`, {
      code: "INVALID_AGENT_ID",
      hint: "只允许小写字母、数字和连字符，首尾必须是字母或数字，例如 my-agent。",
    });
  }

  if (RESERVED_SUBCOMMANDS.includes(id)) {
    throw new LimeError(`Agent id "${id}" 与内置子命令同名。`, {
      code: "INVALID_AGENT_ID",
      hint: `不能使用以下保留字：${RESERVED_SUBCOMMANDS.join("、")}。`,
    });
  }

  if (isBuiltInAgentId(id)) {
    throw builtInAgentIdReservedError(id);
  }
}

const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

export function validateAgentIcon(value: unknown): string {
  if (typeof value !== "string") {
    throw new LimeError('字段 "icon" 必须是字符串。', {
      code: "INVALID_AGENT_CONFIG",
      hint: "Agent 图标必须是单个 Emoji，例如 🤖。",
    });
  }

  const trimmed = value.trim();
  const segments = Array.from(graphemeSegmenter.segment(trimmed));
  if (trimmed.length === 0 || segments.length !== 1) {
    throw new LimeError(
      trimmed.length === 0
        ? '字段 "icon" 不能为空，必须是恰好 1 个 Emoji。'
        : '字段 "icon" 必须是恰好 1 个 Emoji，不能包含多个字形簇。',
      {
        code: "INVALID_AGENT_CONFIG",
        hint: "去掉首尾空白后只能包含一个 Unicode 字形簇，例如 🤖。",
      },
    );
  }

  return trimmed;
}

export interface SplitModelResult {
  provider: string;
  modelId: string;
}

export function splitModel(model: string): SplitModelResult {
  if (typeof model !== "string" || model.length === 0) {
    throw new LimeError("模型格式非法：必须写成 provider/modelId。", {
      code: "INVALID_MODEL",
      hint: "例如 anthropic/claude-sonnet-5。",
    });
  }

  const slash = model.indexOf("/");
  if (slash <= 0 || slash === model.length - 1) {
    throw new LimeError(`模型格式非法："${model}"，必须写成 provider/modelId。`, {
      code: "INVALID_MODEL",
      hint: "按第一个 / 拆分后，提供商和模型 ID 都不能为空。",
    });
  }

  const provider = model.slice(0, slash);
  const modelId = model.slice(slash + 1);
  if (/\s/.test(provider) || /\s/.test(modelId)) {
    throw new LimeError(`模型格式非法："${model}" 含有空白字符。`, {
      code: "INVALID_MODEL",
      hint: "provider 和 modelId 中都不能包含空白字符。",
    });
  }

  return { provider, modelId };
}

export interface NormalizeAgentConfigResult {
  config: AgentConfigDraft;
  unknownFields: Record<string, unknown>;
}

export function normalizeAgentConfig(
  raw: unknown,
  fallbackId?: string,
): NormalizeAgentConfigResult {
  if (!isPlainObject(raw)) {
    throw new LimeError("agent.json 的顶层必须是 JSON 对象。", {
      code: "INVALID_AGENT_CONFIG",
      hint: "检查文件是否以 { 开始、以 } 结束。",
    });
  }

  const rawId = readOwn(raw, "id");
  const id = rawId === undefined ? fallbackId : rawId;
  const draft: Record<string, unknown> = {};

  setIfDefined(draft, "id", id);
  setIfDefined(draft, "name", withDefault(readOwn(raw, "name"), id));
  setIfDefined(draft, "description", withDefault(readOwn(raw, "description"), ""));
  setIfDefined(draft, "icon", readOwn(raw, "icon"));
  setIfDefined(draft, "model", readOwn(raw, "model"));
  setIfDefined(
    draft,
    "thinking",
    withDefault(readOwn(raw, "thinking"), "medium"),
  );
  setIfDefined(
    draft,
    "tools",
    withDefault(readOwn(raw, "tools"), [...DEFAULT_TOOLS]),
  );
  setIfDefined(draft, "prompt", readOwn(raw, "prompt"));
  setIfDefined(draft, "promptMode", withDefault(readOwn(raw, "promptMode"), "append"));
  setIfDefined(draft, "extensions", withDefault(readOwn(raw, "extensions"), []));
  setIfDefined(draft, "skills", withDefault(readOwn(raw, "skills"), []));
  setIfDefined(
    draft,
    "kind",
    withDefault(readOwn(raw, "kind"), "conversational"),
  );
  setIfDefined(draft, "runtime", withDefault(readOwn(raw, "runtime"), "pi-cli"));
  setIfDefined(draft, "inputSchema", readOwn(raw, "inputSchema"));
  setIfDefined(draft, "outputSchema", readOwn(raw, "outputSchema"));

  const unknownFields: Record<string, unknown> = {};
  for (const key of Object.keys(raw)) {
    if (KNOWN_FIELDS.has(key) || PROTECTED_FIELDS.has(key)) {
      continue;
    }
    unknownFields[key] = raw[key];
  }

  return { config: draft as AgentConfigDraft, unknownFields };
}

export interface ValidatedAgentConfig {
  config: AgentConfig;
  warnings: string[];
}

/**
 * 对已规范化的配置做结构校验，不访问文件系统。
 *
 * 资源路径只做字符串层面的包含判断；条目是否存在、是否通过符号链接逃出目录，
 * 由 `assertResourcePaths` 在同步或复制时检查。
 */
export function validateAgentConfig(
  draft: AgentConfigDraft,
  options: ValidateAgentConfigOptions = {},
  unknownFields: Record<string, unknown> = {},
): ValidatedAgentConfig {
  if (typeof draft !== "object" || draft === null || Array.isArray(draft)) {
    throw new LimeError("Agent 配置必须是 JSON 对象。", {
      code: "INVALID_AGENT_CONFIG",
    });
  }

  if (draft.id === undefined) {
    throw new LimeError('agent.json 缺少必填字段 "id"。', {
      code: "INVALID_AGENT_CONFIG",
      hint: "id 只能使用小写字母、数字和连字符，且不能与内置子命令同名。",
    });
  }
  validateAgentId(draft.id);
  const id = draft.id;

  if (options.expectedId !== undefined && id !== options.expectedId) {
    throw new LimeError(
      `agent.json 的 id "${id}" 与 Agent 目录名 "${options.expectedId}" 不一致。`,
      {
        code: "AGENT_ID_MISMATCH",
        hint: "把 id 改成目录名，或把 Agent 目录重命名为 id；两者必须一致。",
      },
    );
  }

  const name = requireString(draft.name, "name");
  const description = requireString(draft.description, "description");
  const icon =
    draft.icon === undefined ? undefined : validateAgentIcon(draft.icon);

  if (draft.model === undefined) {
    throw new LimeError('agent.json 缺少必填字段 "model"。', {
      code: "INVALID_AGENT_CONFIG",
      hint: "model 必须写成 provider/modelId，例如 anthropic/claude-sonnet-5。",
    });
  }
  const model = requireString(draft.model, "model");
  splitModel(model);

  const thinking = requireEnum(draft.thinking, THINKING_LEVELS, "thinking");
  const tools = validateToolList(draft.tools);

  if (draft.prompt === undefined) {
    throw new LimeError('agent.json 缺少必填字段 "prompt"。', {
      code: "INVALID_AGENT_CONFIG",
      hint: "prompt 不能为空。",
    });
  }
  const prompt = requireString(draft.prompt, "prompt");
  if (prompt.trim().length === 0) {
    throw new LimeError('字段 "prompt" 不能为空。', {
      code: "INVALID_AGENT_CONFIG",
      hint: "提示词去掉首尾空白后必须还有内容。",
    });
  }

  const promptMode = requireEnum(draft.promptMode, PROMPT_MODES, "promptMode");
  const extensions = validateResourceList(
    draft.extensions,
    "extensions",
    "扩展",
    options.agentPath,
  );
  const skills = validateResourceList(
    draft.skills,
    "skills",
    "技能",
    options.agentPath,
  );
  const kind = requireEnum(draft.kind, AGENT_KINDS, "kind");
  const runtime = requireEnum(
    draft.runtime,
    AGENT_RUNTIME_KINDS,
    "runtime",
  );
  const inputSchema = validateSchema(draft.inputSchema, "inputSchema");
  const outputSchema = validateSchema(draft.outputSchema, "outputSchema");

  const warnings: string[] = [];
  for (const key of Object.keys(unknownFields)) {
    if (PROTECTED_FIELDS.has(key)) {
      continue;
    }
    warnings.push(`agent.json 含未知字段 "${key}"，已原样保留。`);
  }
  warnings.push(...toolWarnings(tools, extensions));

  const config: AgentConfig = {
    id,
    name,
    description,
    ...(icon === undefined ? {} : { icon }),
    model,
    thinking,
    tools,
    prompt,
    promptMode,
    extensions,
    skills,
    kind,
    runtime,
    ...(inputSchema === undefined ? {} : { inputSchema }),
    ...(outputSchema === undefined ? {} : { outputSchema }),
  };

  return { config, warnings };
}

export async function loadAgent(
  ctx: CoreContext,
  id: string,
): Promise<LoadedAgent> {
  if (isBuiltInAgentId(id)) {
    throw builtInAgentNoConfigError(id);
  }
  validateAgentId(id);
  const agentPath = agentDir(ctx, id);
  return loadAgentFromDir(agentPath, id);
}

export interface LoadedAgentConfigFile {
  draft: AgentConfigDraft;
  unknownFields: Record<string, unknown>;
}

export async function loadAgentConfigFile(
  configPath: string,
  fallbackId?: string,
): Promise<LoadedAgentConfigFile> {
  let text: string;

  try {
    text = await readFile(configPath, "utf8");
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      throw new LimeError(`找不到配置文件：${configPath}。`, {
        code: "CONFIG_FILE_NOT_FOUND",
        hint: "检查 --config 或 --prompt-file 的路径是否正确。",
        cause: error,
      });
    }
    throw new LimeError(
      `读取配置文件失败：${configPath}：${errorMessage(error)}`,
      {
        code: "READ_AGENT_CONFIG_FAILED",
        hint: "检查文件权限。",
        cause: error,
      },
    );
  }

  const raw = parseAgentConfigJson(text, configPath);
  if (!isPlainObject(raw)) {
    throw new LimeError(`配置文件 ${configPath} 的顶层必须是 JSON 对象。`, {
      code: "INVALID_AGENT_CONFIG",
      hint: "检查文件是否以 { 开始、以 } 结束。",
    });
  }

  try {
    const normalized = normalizeAgentConfig(raw, fallbackId);
    return {
      draft: normalized.config,
      unknownFields: normalized.unknownFields,
    };
  } catch (error) {
    if (isLimeError(error)) {
      throw new LimeError(`${configPath}：${error.message}`, {
        code: error.code,
        hint: error.hint,
        cause: error,
      });
    }
    throw error;
  }
}

export async function loadAgentFromDir(
  agentPath: string,
  expectedId?: string,
): Promise<LoadedAgent> {
  const configPath = join(agentPath, "agent.json");
  let loadedFile: LoadedAgentConfigFile;

  try {
    loadedFile = await loadAgentConfigFile(configPath);
  } catch (error) {
    if (isLimeError(error) && error.code === "CONFIG_FILE_NOT_FOUND") {
      throw new LimeError(
        expectedId === undefined
          ? `找不到 Agent 配置文件：${configPath}。`
          : `Agent "${expectedId}" 不存在：找不到 ${configPath}。`,
        {
          code: "AGENT_NOT_FOUND",
          hint:
            expectedId === undefined
              ? "检查 Agent 目录是否完整。"
              : `运行 lime new ${expectedId} 创建 Agent。`,
          cause: error,
        },
      );
    }
    throw error;
  }

  const { config, warnings } = validateAgentConfig(
    loadedFile.draft,
    { expectedId, agentPath },
    loadedFile.unknownFields,
  );

  return {
    config,
    unknownFields: loadedFile.unknownFields,
    warnings,
    agentPath,
  };
}

export async function assertResourcePaths(
  agentPath: string,
  config: AgentConfig,
): Promise<void> {
  await assertResourceList(agentPath, "extensions", "扩展", config.extensions);
  await assertResourceList(agentPath, "skills", "技能", config.skills);
}

async function assertResourceList(
  agentPath: string,
  field: "extensions" | "skills",
  label: string,
  entries: string[],
): Promise<void> {
  if (entries.length === 0) {
    return;
  }

  const base = resolve(agentPath, field);
  let realBase: string;
  try {
    realBase = await realpath(base);
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      throw new LimeError(`${label}目录不存在：${base}。`, {
        code: "RESOURCE_DIR_NOT_FOUND",
        hint: `创建 ${field}/ 目录并放入配置中列出的文件后再运行。`,
        cause: error,
      });
    }
    throw new LimeError(
      `无法解析${label}目录 ${base}：${errorMessage(error)}`,
      {
        code: "RESOURCE_REALPATH_FAILED",
        hint: "检查路径权限和符号链接指向。",
        cause: error,
      },
    );
  }

  for (const entry of entries) {
    const candidate = resolve(agentPath, entry);
    if (!isInside(base, candidate)) {
      throw new LimeError(
        `${label}路径 "${entry}" 不在 ${field}/ 目录内。`,
        {
          code: "RESOURCE_PATH_ESCAPE",
          hint: `路径必须写成 ${field}/...，不能通过 .. 或绝对路径指向目录外。`,
        },
      );
    }

    let realCandidate: string;
    try {
      realCandidate = await realpath(candidate);
    } catch (error) {
      if (isErrno(error, "ENOENT")) {
        throw new LimeError(
          `${label}路径不存在：${candidate}（配置值 "${entry}"）。`,
          {
            code: "RESOURCE_NOT_FOUND",
            hint: `检查 ${field}/ 下的文件或目录是否与配置一致。`,
            cause: error,
          },
        );
      }
      throw new LimeError(
        `无法解析${label}路径 ${candidate}：${errorMessage(error)}`,
        {
          code: "RESOURCE_REALPATH_FAILED",
          hint: "检查路径权限和符号链接指向。",
          cause: error,
        },
      );
    }

    if (!isInside(realBase, realCandidate)) {
      throw new LimeError(
        `${label}路径通过符号链接逃出了 ${field}/ 目录：${realCandidate}（配置值 "${entry}"）。`,
        {
          code: "RESOURCE_PATH_ESCAPE",
          hint: "移除指向目录外的符号链接，或把文件放到 Agent 的对应目录内。",
        },
      );
    }
  }
}

export async function writeAgentConfig(
  dir: string,
  config: AgentConfig,
  unknownFields: Record<string, unknown> = {},
): Promise<void> {
  const target = join(dir, "agent.json");
  const temp = join(dir, `.agent.json.tmp-${randomUUID()}`);

  const output: Record<string, unknown> = {
    id: config.id,
    name: config.name,
    description: config.description,
    ...(config.icon === undefined ? {} : { icon: config.icon }),
    model: config.model,
    thinking: config.thinking,
    tools: config.tools,
    prompt: config.prompt,
    promptMode: config.promptMode,
    extensions: config.extensions,
    skills: config.skills,
    kind: config.kind,
    runtime: config.runtime,
  };
  if (config.inputSchema !== undefined) {
    output.inputSchema = config.inputSchema;
  }
  if (config.outputSchema !== undefined) {
    output.outputSchema = config.outputSchema;
  }
  for (const key of Object.keys(unknownFields)) {
    if (KNOWN_FIELDS.has(key) || PROTECTED_FIELDS.has(key)) {
      continue;
    }
    output[key] = unknownFields[key];
  }

  const content = `${JSON.stringify(output, null, 2)}\n`;

  try {
    await writeFile(temp, content, { encoding: "utf8", flag: "wx" });
    await rename(temp, target);
  } catch (error) {
    throw new LimeError(
      `写入 Agent 配置失败：${target}：${errorMessage(error)}`,
      {
        code: "WRITE_AGENT_CONFIG_FAILED",
        hint: "检查 Agent 目录是否存在且可写，以及 agent.json 是否为普通文件。",
        cause: error,
      },
    );
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readOwn(raw: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(raw, key) ? raw[key] : undefined;
}

function withDefault(value: unknown, fallback: unknown): unknown {
  return value === undefined ? fallback : value;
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

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string") {
    throw new LimeError(`字段 "${field}" 必须是字符串。`, {
      code: "INVALID_AGENT_CONFIG",
    });
  }
  return value;
}

function requireEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new LimeError(
      `字段 "${field}" 必须是以下值之一：${allowed.join("、")}。`,
      { code: "INVALID_AGENT_CONFIG" },
    );
  }
  return value as T;
}

function validateToolList(value: unknown): string[] {
  if (!Array.isArray(value)) {
    throw new LimeError('字段 "tools" 必须是字符串数组。', {
      code: "INVALID_AGENT_CONFIG",
    });
  }

  const tools: string[] = [];
  for (const tool of value) {
    if (typeof tool !== "string" || tool.trim().length === 0) {
      throw new LimeError('字段 "tools" 的每个条目都必须是非空字符串。', {
        code: "INVALID_AGENT_CONFIG",
        hint: "pi 会静默忽略无法识别的工具名，但空名字一定是配置错误。",
      });
    }
    tools.push(tool);
  }
  return tools;
}

function validateResourceList(
  value: unknown,
  field: "extensions" | "skills",
  label: string,
  agentPath: string | undefined,
): string[] {
  if (!Array.isArray(value)) {
    throw new LimeError(`字段 "${field}" 必须是字符串数组。`, {
      code: "INVALID_AGENT_CONFIG",
    });
  }

  const entries: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || entry.trim().length === 0) {
      throw new LimeError(
        `字段 "${field}" 的每个条目都必须是非空字符串。`,
        { code: "INVALID_AGENT_CONFIG" },
      );
    }
    if (entry.includes("\0")) {
      throw new LimeError(
        `字段 "${field}" 的路径不能包含 NUL 字符："${JSON.stringify(entry)}"。`,
        { code: "INVALID_AGENT_CONFIG" },
      );
    }
    if (isAbsolute(entry)) {
      throw new LimeError(
        `${label}路径必须是相对 Agent 根目录的路径："${entry}"。`,
        {
          code: "INVALID_AGENT_CONFIG",
          hint: `例如 ${field}/my-file.ts，不能以 / 开头。`,
        },
      );
    }

    if (agentPath !== undefined) {
      const base = resolve(agentPath, field);
      const candidate = resolve(agentPath, entry);
      if (!isInside(base, candidate)) {
        throw new LimeError(
          `${label}路径 "${entry}" 不在 ${field}/ 目录内。`,
          {
            code: "INVALID_AGENT_CONFIG",
            hint: `路径必须写成 ${field}/...，不能通过 .. 或绝对路径指向目录外。`,
          },
        );
      }
    }

    entries.push(entry);
  }
  return entries;
}

function validateSchema(value: unknown, field: string): object | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new LimeError(
      `字段 "${field}" 必须是 JSON 对象，不能是 null 或数组。`,
      { code: "INVALID_AGENT_CONFIG" },
    );
  }
  return value;
}

function toolWarnings(tools: string[], extensions: string[]): string[] {
  const warnings: string[] = [];
  for (const tool of tools) {
    if (BUILTIN_TOOLS.includes(tool)) {
      continue;
    }

    if (extensions.length === 0) {
      warnings.push(
        `工具 "${tool}" 不是 pi 的内置工具；当前 extensions 为空，pi 可能忽略这个工具。`,
      );
      continue;
    }

    const similar = BUILTIN_TOOLS.find(
      (builtin) => levenshtein(tool, builtin) === 1,
    );
    if (similar !== undefined) {
      warnings.push(
        `工具 "${tool}" 与内置工具 "${similar}" 名称相近，可能是拼写错误。`,
      );
    }
  }
  return warnings;
}

function levenshtein(a: string, b: string): number {
  const previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  const current = new Array<number>(b.length + 1);

  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const substitution = previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1);
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        substitution,
      );
    }
    for (let j = 0; j <= b.length; j += 1) {
      previous[j] = current[j];
    }
  }

  return previous[b.length];
}

interface JsonLocation {
  line: number;
  column: number;
}

function parseAgentConfigJson(text: string, path: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    const message = errorMessage(error);
    const location = extractJsonLocation(message, text);
    const where =
      location === undefined
        ? path
        : `${path}:${location.line}:${location.column}`;
    throw new LimeError(`配置文件 JSON 解析失败：${where}：${message}`, {
      code: "INVALID_AGENT_JSON",
      hint: "检查 agent.json 的 JSON 语法，注意逗号、引号和括号是否配对。",
      cause: error,
    });
  }
}

function extractJsonLocation(
  message: string,
  text: string,
): JsonLocation | undefined {
  const lineColumn = /\(line (\d+) column (\d+)\)/.exec(message);
  if (lineColumn !== null) {
    return {
      line: Number(lineColumn[1]),
      column: Number(lineColumn[2]),
    };
  }

  const position = /at position (\d+)/.exec(message);
  if (position === null) {
    return undefined;
  }
  return offsetToLineColumn(text, Number(position[1]));
}

function offsetToLineColumn(text: string, offset: number): JsonLocation {
  const clamped = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lineStart = 0;

  for (let index = 0; index < clamped; index += 1) {
    if (text.charCodeAt(index) === 10) {
      line += 1;
      lineStart = index + 1;
    }
  }

  return { line, column: clamped - lineStart + 1 };
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as NodeJS.ErrnoException).code === code
  );
}
