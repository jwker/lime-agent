import { randomUUID } from "node:crypto";
import {
  cp,
  lstat,
  mkdir,
  readdir,
  realpath,
  rename,
  rm,
} from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import {
  builtInAgentReadOnlyError,
  isBuiltInAgentId,
  listBuiltInAgents,
} from "./builtin-agents.js";
import type { CoreContext } from "./context.js";
import {
  type AgentConfig,
  type AgentKind,
  type AgentRuntimeKind,
  type AgentSummary,
  type PromptMode,
  type ThinkingLevel,
  assertResourcePaths,
  loadAgent,
  normalizeAgentConfig,
  validateAgentConfig,
  validateAgentId,
  writeAgentConfig,
} from "./config.js";
import { LimeError, errorMessage, isLimeError } from "./errors.js";
import {
  agentDir,
  agentsDir,
  ensureAgentDirsAt,
  ensureRoot,
  isInside,
  localTimestamp,
  trashDir,
} from "./paths.js";
import { syncAgentAt } from "./sync.js";

export interface CreateAgentInput {
  id: string;
  name?: string;
  description?: string;
  icon?: string;
  model: string;
  thinking?: ThinkingLevel;
  tools?: string[];
  prompt: string;
  promptMode?: PromptMode;
  extensions?: string[];
  skills?: string[];
  kind?: AgentKind;
  runtime?: AgentRuntimeKind;
  inputSchema?: object;
  outputSchema?: object;
  unknownFields?: Record<string, unknown>;
}

interface ResourceSource {
  agentPath: string;
}

export async function createAgent(
  ctx: CoreContext,
  input: CreateAgentInput,
): Promise<AgentConfig> {
  return createAgentInternal(ctx, input);
}

export async function copyAgent(
  ctx: CoreContext,
  sourceId: string,
  targetId: string,
  name?: string,
): Promise<AgentConfig> {
  if (isBuiltInAgentId(sourceId)) {
    throw builtInAgentReadOnlyError(sourceId);
  }
  validateAgentId(sourceId);
  validateAgentId(targetId);
  await ensureRoot(ctx);

  if (sourceId === targetId) {
    throw new LimeError(`不能把 Agent "${sourceId}" 复制到它自己。`, {
      code: "COPY_SAME_AGENT",
      hint: "换一个目标 id。",
    });
  }

  const source = await loadAgent(ctx, sourceId);
  const targetName = name ?? `${source.config.name} 副本`;
  if (targetName === source.config.name) {
    throw new LimeError(`副本名称不能与源 Agent 名称相同："${targetName}"。`, {
      code: "COPY_SAME_NAME",
      hint: "换一个名称，或用 --name 明确指定。",
    });
  }

  const input: CreateAgentInput = {
    id: targetId,
    name: targetName,
    description: source.config.description,
    ...(source.config.icon === undefined ? {} : { icon: source.config.icon }),
    model: source.config.model,
    thinking: source.config.thinking,
    tools: [...source.config.tools],
    prompt: source.config.prompt,
    promptMode: source.config.promptMode,
    extensions: [...source.config.extensions],
    skills: [...source.config.skills],
    kind: source.config.kind,
    runtime: source.config.runtime,
    ...(source.config.inputSchema === undefined
      ? {}
      : { inputSchema: source.config.inputSchema }),
    ...(source.config.outputSchema === undefined
      ? {}
      : { outputSchema: source.config.outputSchema }),
  };

  return createAgentInternal(ctx, input, { agentPath: source.agentPath });
}

async function createAgentInternal(
  ctx: CoreContext,
  input: CreateAgentInput,
  source?: ResourceSource,
): Promise<AgentConfig> {
  validateAgentId(input.id);
  await ensureRoot(ctx);

  const targetPath = agentDir(ctx, input.id);
  await assertAgentAbsent(targetPath, input.id);

  const { unknownFields: extraUnknownFields, ...rawInput } = input;
  const normalized = normalizeAgentConfig(rawInput, input.id);
  const unknownFields = {
    ...normalized.unknownFields,
    ...extraUnknownFields,
  };

  const { config } = validateAgentConfig(
    normalized.config,
    { expectedId: input.id, agentPath: targetPath },
    unknownFields,
  );

  const tempPath = join(
    agentsDir(ctx),
    `.tmp-${input.id}-${randomUUID().slice(0, 8)}`,
  );
  let moved = false;

  try {
    await mkdir(tempPath, { recursive: true });
    await ensureAgentDirsAt(tempPath);
    await writeAgentConfig(tempPath, config, unknownFields);

    if (source !== undefined) {
      await copyAgentResources(source.agentPath, tempPath, config);
      await assertResourcePaths(tempPath, config);
    }

    try {
      await syncAgentAt(tempPath, config, { settingsAgentPath: targetPath });
    } catch (error) {
      throw addNewAgentResourceHint(error);
    }

    await assertAgentAbsent(targetPath, input.id);
    try {
      await rename(tempPath, targetPath);
    } catch (error) {
      throw new LimeError(
        `创建 Agent "${input.id}" 失败：无法把临时目录移动到 ${targetPath}：${errorMessage(error)}`,
        {
          code: "CREATE_AGENT_FAILED",
          hint: "检查目标目录是否被其他进程占用，或磁盘是否可写。",
          cause: error,
        },
      );
    }
    moved = true;
    return config;
  } finally {
    if (!moved) {
      await rm(tempPath, { recursive: true, force: true }).catch(() => {});
    }
  }
}

async function copyAgentResources(
  sourceAgentPath: string,
  targetAgentPath: string,
  config: AgentConfig,
): Promise<void> {
  await copyResourceField(
    "extensions",
    "扩展",
    sourceAgentPath,
    targetAgentPath,
    config.extensions,
  );
  await copyResourceField(
    "skills",
    "技能",
    sourceAgentPath,
    targetAgentPath,
    config.skills,
  );
}

async function copyResourceField(
  field: "extensions" | "skills",
  label: string,
  sourceAgentPath: string,
  targetAgentPath: string,
  entries: string[],
): Promise<void> {
  if (entries.length === 0) {
    return;
  }

  const base = resolve(sourceAgentPath, field);
  let realBase: string;
  try {
    realBase = await realpath(base);
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      throw new LimeError(`${label}目录不存在：${base}。`, {
        code: "RESOURCE_DIR_NOT_FOUND",
        hint: "源 Agent 的配置与文件不一致，先修复源 Agent。",
        cause: error,
      });
    }
    throw new LimeError(`无法解析${label}目录 ${base}：${errorMessage(error)}`, {
      code: "RESOURCE_REALPATH_FAILED",
      hint: "检查路径权限和符号链接指向。",
      cause: error,
    });
  }

  await assertNoSymlinks(base, label);

  const seen = new Set<string>();
  for (const entry of entries) {
    const source = resolve(sourceAgentPath, entry);
    if (!isInside(base, source)) {
      throw new LimeError(`${label}路径 "${entry}" 不在 ${field}/ 目录内。`, {
        code: "RESOURCE_PATH_ESCAPE",
        hint: `路径必须写成 ${field}/...，不能通过 .. 或绝对路径指向目录外。`,
      });
    }

    let realSource: string;
    try {
      realSource = await realpath(source);
    } catch (error) {
      if (isErrno(error, "ENOENT")) {
        throw new LimeError(
          `${label}路径不存在：${source}（配置值 "${entry}"）。`,
          {
            code: "RESOURCE_NOT_FOUND",
            hint: `检查 ${field}/ 下的文件或目录是否与配置一致。`,
            cause: error,
          },
        );
      }
      throw new LimeError(
        `无法解析${label}路径 ${source}：${errorMessage(error)}`,
        {
          code: "RESOURCE_REALPATH_FAILED",
          hint: "检查路径权限和符号链接指向。",
          cause: error,
        },
      );
    }

    if (!isInside(realBase, realSource)) {
      throw new LimeError(
        `${label}路径通过符号链接逃出了 ${field}/ 目录：${realSource}（配置值 "${entry}"）。`,
        {
          code: "RESOURCE_PATH_ESCAPE",
          hint: "移除指向目录外的符号链接，或把文件放到 Agent 的对应目录内。",
        },
      );
    }

    if (seen.has(realSource)) {
      continue;
    }
    seen.add(realSource);

    await assertNoSymlinks(source, label);

    const destination = join(
      targetAgentPath,
      field,
      relative(base, source),
    );
    await mkdir(dirname(destination), { recursive: true });
    try {
      await cp(source, destination, {
        recursive: true,
        force: false,
        errorOnExist: true,
        dereference: false,
      });
    } catch (error) {
      throw new LimeError(
        `复制${label}失败：${source} -> ${destination}：${errorMessage(error)}`,
        {
          code: "COPY_RESOURCE_FAILED",
          hint: "检查源文件和目标目录权限。",
          cause: error,
        },
      );
    }
  }
}

async function assertNoSymlinks(target: string, label: string): Promise<void> {
  const info = await lstat(target);
  if (info.isSymbolicLink()) {
    throw new LimeError(`第一期不支持复制符号链接：${target}。`, {
      code: "COPY_SYMLINK_NOT_SUPPORTED",
      hint: `把 ${label}文件或目录替换成真实文件，再重新复制。`,
    });
  }

  if (info.isDirectory()) {
    const children = await readdir(target);
    for (const child of children) {
      await assertNoSymlinks(join(target, child), label);
    }
  }
}

export async function removeAgent(
  ctx: CoreContext,
  id: string,
): Promise<string> {
  if (isBuiltInAgentId(id)) {
    throw builtInAgentReadOnlyError(id);
  }
  await ensureRoot(ctx);
  validateAgentId(id);

  const source = agentDir(ctx, id);
  if (!(await pathExists(source))) {
    throw new LimeError(`Agent "${id}" 不存在：${source}。`, {
      code: "AGENT_NOT_FOUND",
      hint: "运行 lime agents 查看已有 Agent。",
    });
  }

  const baseName = `${id}-${localTimestamp()}`;
  let archived = join(trashDir(ctx), baseName);
  for (let attempt = 0; attempt < 10 && (await pathExists(archived)); attempt += 1) {
    archived = join(
      trashDir(ctx),
      `${baseName}-${randomUUID().slice(0, 4)}`,
    );
  }

  try {
    await rename(source, archived);
  } catch (error) {
    throw new LimeError(
      `归档 Agent "${id}" 失败：${errorMessage(error)}`,
      {
        code: "REMOVE_AGENT_FAILED",
        hint: "检查 Agent 目录和 .trash/ 是否可写。",
        cause: error,
      },
    );
  }

  return archived;
}

export async function listAgents(ctx: CoreContext): Promise<AgentSummary[]> {
  const builtIns: AgentSummary[] = listBuiltInAgents().map((agent) => ({
    id: agent.id,
    name: agent.name,
    description: agent.description,
    icon: agent.icon,
    builtIn: true,
    readOnly: true,
    feature: agent.feature,
  }));

  let entries;
  try {
    entries = await readdir(agentsDir(ctx), { withFileTypes: true });
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return builtIns;
    }
    throw new LimeError(
      `读取 Agent 列表失败：${errorMessage(error)}`,
      {
        code: "LIST_AGENTS_FAILED",
        hint: "检查数据目录是否可读。",
        cause: error,
      },
    );
  }

  const summaries: AgentSummary[] = [];
  for (const entry of entries) {
    if (
      !entry.isDirectory() ||
      entry.name.startsWith(".") ||
      isBuiltInAgentId(entry.name)
    ) {
      continue;
    }

    try {
      const loaded = await loadAgent(ctx, entry.name);
      summaries.push({
        id: loaded.config.id,
        name: loaded.config.name,
        description: loaded.config.description,
        model: loaded.config.model,
        ...(loaded.config.icon === undefined
          ? {}
          : { icon: loaded.config.icon }),
      });
    } catch {
      // 配置缺失或非法时跳过，不阻止列出其他 Agent。
    }
  }

  summaries.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return [...builtIns, ...summaries];
}

async function assertAgentAbsent(target: string, id: string): Promise<void> {
  try {
    await lstat(target);
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return;
    }
    throw new LimeError(`检查 Agent 目录失败：${target}：${errorMessage(error)}`, {
      code: "CHECK_AGENT_FAILED",
      cause: error,
    });
  }

  throw new LimeError(`Agent "${id}" 已存在：${target}。`, {
    code: "AGENT_EXISTS",
    hint: `换一个 id，或先运行 lime remove ${id} 归档旧 Agent。`,
  });
}

function addNewAgentResourceHint(error: unknown): unknown {
  if (
    !isLimeError(error) ||
    !error.code.startsWith("RESOURCE_")
  ) {
    return error;
  }

  return new LimeError(error.message, {
    code: error.code,
    hint: `${error.hint === undefined ? "" : `${error.hint} `}新建 Agent 时 extensions/skills 必须为空：先创建空 Agent，放入文件后再 edit 和 sync，或用 copy。`,
    exitCode: error.exitCode,
    cause: error,
  });
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await lstat(target);
    return true;
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return false;
    }
    throw error;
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
