import { realpath, stat } from "node:fs/promises";
import { isAbsolute, resolve } from "node:path";
import type { CoreContext } from "./context.js";
import { LimeError, errorMessage } from "./errors.js";
import { workspaceDir } from "./paths.js";
import { sessionScopeDir } from "./sessions.js";
import type { ProjectTrust, RunOptions } from "./runtime/types.js";

export interface ResolvedRunContext {
  workingDirectory: string;
  projectTrust: ProjectTrust;
  isWorkspace: boolean;
  sessionDir: string;
}

export async function resolveRunContext(
  ctx: CoreContext,
  id: string,
  options: RunOptions = {},
): Promise<ResolvedRunContext> {
  const workspace = await canonicalDirectory(
    workspaceDir(ctx, id),
  );
  const requested = options.workingDirectory;

  if (
    requested !== undefined &&
    (requested.length === 0 || !isAbsolute(requested))
  ) {
    throw invalidWorkingDirectory(
      requested,
      "workingDirectory 必须是绝对路径。",
    );
  }

  const workingDirectory =
    requested === undefined
      ? workspace
      : await canonicalDirectory(requested);
  const isWorkspace = workingDirectory === workspace;
  const projectTrust: ProjectTrust = isWorkspace
    ? "ignore"
    : (options.projectTrust ?? "ignore");

  return {
    workingDirectory,
    projectTrust,
    isWorkspace,
    sessionDir: sessionScopeDir(ctx, id, workingDirectory),
  };
}

async function canonicalDirectory(path: string): Promise<string> {
  const target = resolve(path);
  let stats;
  try {
    stats = await stat(target);
  } catch (error) {
    throw invalidWorkingDirectory(
      path,
      `无法访问工作目录：${errorMessage(error)}`,
      error,
    );
  }
  if (!stats.isDirectory()) {
    throw invalidWorkingDirectory(path, "工作目录不是目录。");
  }
  try {
    return await realpath(target);
  } catch (error) {
    throw invalidWorkingDirectory(
      path,
      `无法解析工作目录：${errorMessage(error)}`,
      error,
    );
  }
}

function invalidWorkingDirectory(
  path: string,
  detail: string,
  cause?: unknown,
): LimeError {
  const display = path.length === 0 ? JSON.stringify(path) : path;
  return new LimeError(`工作目录无效：${display}：${detail}`, {
    code: "INVALID_WORKING_DIR",
    hint: "检查传入的工作目录是否存在且是目录。",
    ...(cause === undefined ? {} : { cause }),
  });
}
