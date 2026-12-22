import { randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import {
  builtInAgentReadOnlyError,
  isBuiltInAgentId,
} from "./builtin-agents.js";
import type { CoreContext } from "./context.js";
import {
  type AgentConfig,
  assertResourcePaths,
  loadAgent,
  splitModel,
} from "./config.js";
import { LimeError, errorMessage, isLimeError } from "./errors.js";
import { ensureDirs, localTimestamp, workspaceDir } from "./paths.js";

export interface BuiltSettings {
  defaultProvider: string;
  defaultModel: string;
  defaultThinkingLevel: string;
  defaultTools: string[];
  extensions: string[];
  skills: string[];
  sessionDir: string;
}

export function buildSettings(
  config: AgentConfig,
  agentPath: string,
  env: NodeJS.ProcessEnv = process.env,
): BuiltSettings {
  void env;
  const { provider, modelId } = splitModel(config.model);

  return {
    defaultProvider: provider,
    defaultModel: modelId,
    defaultThinkingLevel: config.thinking,
    defaultTools: [...config.tools],
    extensions: config.extensions.map((entry) => resolve(agentPath, entry)),
    skills: config.skills.map((entry) => resolve(agentPath, entry)),
    sessionDir: "../sessions",
  };
}

export async function syncAgent(ctx: CoreContext, id: string): Promise<void> {
  if (isBuiltInAgentId(id)) {
    throw builtInAgentReadOnlyError(id);
  }
  const loaded = await loadAgent(ctx, id);
  await ensureDirs(ctx, id);
  await syncAgentAt(loaded.agentPath, loaded.config);
}

export interface SyncAgentOptions {
  env?: NodeJS.ProcessEnv;
  /**
   * 写入 pi 设置时使用的 Agent 目录。创建 Agent 时目录还在临时位置，
   * 扩展和技能必须按最终的 Agent 目录生成绝对路径。
   */
  settingsAgentPath?: string;
}

export async function syncAgentAt(
  agentPath: string,
  config: AgentConfig,
  options: SyncAgentOptions = {},
): Promise<void> {
  await assertResourcePaths(agentPath, config);

  const workspace = join(agentPath, "workspace");
  const tempPi = join(workspace, `.pi.tmp-${randomUUID()}`);

  try {
    await mkdir(tempPi, { recursive: true });

    const settings = buildSettings(
      config,
      options.settingsAgentPath ?? agentPath,
      options.env ?? process.env,
    );
    await writeFile(
      join(tempPi, "settings.json"),
      `${JSON.stringify(settings, null, 2)}\n`,
      "utf8",
    );

    const promptFile =
      config.promptMode === "replace" ? "SYSTEM.md" : "APPEND_SYSTEM.md";
    await writeFile(
      join(tempPi, promptFile),
      ensureTrailingNewline(config.prompt),
      "utf8",
    );

    await installPiDir(workspace, tempPi);
  } catch (error) {
    if (isLimeError(error)) {
      throw error;
    }
    throw new LimeError(
      `同步 Agent 配置失败：${agentPath}：${errorMessage(error)}`,
      {
        code: "SYNC_AGENT_FAILED",
        hint: "检查 Agent 目录和 workspace/ 是否可写。",
        cause: error,
      },
    );
  } finally {
    await rm(tempPi, { recursive: true, force: true }).catch(() => {});
  }
}

function ensureTrailingNewline(value: string): string {
  return value.endsWith("\n") ? value : `${value}\n`;
}

async function installPiDir(workspace: string, tempPi: string): Promise<void> {
  const piDir = join(workspace, ".pi");
  let backup: string | undefined;

  if (await pathExists(piDir)) {
    const timestamp = localTimestamp();
    backup = join(workspace, `.pi.bak-${timestamp}`);
    for (
      let attempt = 0;
      attempt < 10 && (await pathExists(backup));
      attempt += 1
    ) {
      backup = join(
        workspace,
        `.pi.bak-${timestamp}-${randomUUID().slice(0, 4)}`,
      );
    }
    try {
      await rename(piDir, backup);
    } catch (error) {
      if (!isErrno(error, "ENOENT")) {
        throw error;
      }
      backup = undefined;
    }
  }

  try {
    await rename(tempPi, piDir);
  } catch (error) {
    if (backup !== undefined && !(await pathExists(piDir))) {
      await rename(backup, piDir).catch(() => {});
    }
    throw error;
  }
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

export function piDir(ctx: CoreContext, id: string): string {
  return join(workspaceDir(ctx, id), ".pi");
}
