import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { CoreContext } from "../context.js";
import { LimeError, errorMessage } from "../errors.js";
import { agentDir } from "../paths.js";
import type { ResolvedRunContext } from "../run-context.js";
import { piDir } from "../sync.js";
import type { AgentSpec } from "./types.js";

export interface PiLaunchInput {
  ctx: CoreContext;
  spec: AgentSpec;
  mode: "open" | "invoke";
  sessionId?: string;
  runContext: ResolvedRunContext;
  env?: NodeJS.ProcessEnv;
}

export interface PiLaunch {
  cwd: string;
  args: string[];
  sessionDir: string;
}

export async function assemblePiLaunch(
  input: PiLaunchInput,
): Promise<PiLaunch> {
  const { ctx, spec, mode, sessionId, runContext } = input;
  const env = input.env ?? process.env;

  if (mode === "open" && sessionId === undefined) {
    throw new LimeError("交互式运行需要会话 id。", {
      code: "MISSING_SESSION_ID",
      hint: "显式传入会话 id，或使用默认会话。",
    });
  }

  const args: string[] = [];
  if (mode === "invoke") {
    args.push("-p");
  }
  if (sessionId === undefined) {
    args.push("--no-session");
  } else {
    args.push("--session-id", sessionId);
  }

  args.push("--session-dir", runContext.sessionDir);

  args.push("--model", spec.model, "--thinking", spec.thinking);
  if (spec.tools.length > 0) {
    args.push("--tools", spec.tools.join(","));
  } else {
    args.push("--no-tools");
  }

  const agentPath = agentDir(ctx, spec.id);
  for (const extension of spec.extensions) {
    args.push("-e", resolve(agentPath, extension));
  }
  for (const skill of spec.skills) {
    args.push("--skill", resolve(agentPath, skill));
  }

  await appendPromptArgs(args, {
    ctx,
    spec,
    runContext,
    env,
  });

  args.push(
    runContext.projectTrust === "approve" ? "--approve" : "--no-approve",
  );

  return {
    cwd: runContext.workingDirectory,
    args,
    sessionDir: runContext.sessionDir,
  };
}

async function appendPromptArgs(
  args: string[],
  input: {
    ctx: CoreContext;
    spec: AgentSpec;
    runContext: ResolvedRunContext;
    env: NodeJS.ProcessEnv;
  },
): Promise<void> {
  const { ctx, spec, runContext, env } = input;
  const userPiDir = resolveUserPiDir(env);
  const projectTrusted = runContext.projectTrust === "approve";
  const projectPiDir = join(runContext.workingDirectory, ".pi");

  const agentPromptFile =
    spec.promptMode === "replace"
      ? join(piDir(ctx, spec.id), "SYSTEM.md")
      : join(piDir(ctx, spec.id), "APPEND_SYSTEM.md");
  const userSystem = join(userPiDir, "SYSTEM.md");
  const userAppend = join(userPiDir, "APPEND_SYSTEM.md");
  const projectSystem = join(projectPiDir, "SYSTEM.md");
  const projectAppend = join(projectPiDir, "APPEND_SYSTEM.md");

  let systemPrompt: string | undefined;
  if (spec.promptMode === "replace" && (await isFile(agentPromptFile))) {
    systemPrompt = agentPromptFile;
  } else if (projectTrusted && (await isFile(projectSystem))) {
    systemPrompt = projectSystem;
  } else if (await isFile(userSystem)) {
    systemPrompt = userSystem;
  }
  if (systemPrompt !== undefined) {
    args.push("--system-prompt", systemPrompt);
  }

  const appendSources: string[] = [];
  if (await isFile(userAppend)) {
    appendSources.push(userAppend);
  }
  if (projectTrusted && (await isFile(projectAppend))) {
    appendSources.push(projectAppend);
  }
  if (
    spec.promptMode === "append" &&
    (await isFile(agentPromptFile))
  ) {
    appendSources.push(agentPromptFile);
  }
  for (const source of appendSources) {
    args.push("--append-system-prompt", source);
  }
}

function resolveUserPiDir(env: NodeJS.ProcessEnv): string {
  const configured = env.PI_CODING_AGENT_DIR?.trim();
  if (configured !== undefined && configured.length > 0) {
    return configured;
  }
  return join(homedir(), ".pi", "agent");
}

async function isFile(path: string): Promise<boolean> {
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
