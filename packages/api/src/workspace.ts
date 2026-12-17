import { readdir, realpath, stat } from "node:fs/promises";
import { basename, isAbsolute, join, resolve } from "node:path";
import {
  agentDir,
  isInside,
  LimeError,
  loadAgent,
  workspaceDir,
  type CoreContext,
} from "@lime/core";

const EXCLUDED_NAMES = new Set([".git", ".DS_Store", "node_modules"]);

const IMAGE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".svg",
  ".bmp",
]);

const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown"]);
const HTML_EXTENSIONS = new Set([".html", ".htm"]);

const nameCollator = new Intl.Collator("zh-CN", {
  numeric: true,
  sensitivity: "base",
});

export type WorkspacePreviewType =
  | "html"
  | "markdown"
  | "image"
  | "unsupported";

export type WorkspaceEntry =
  | { name: string; path: string; type: "directory" }
  | {
      name: string;
      path: string;
      type: "file";
      size: number;
      previewType: WorkspacePreviewType;
    };

export interface WorkspaceListing {
  path: string;
  entries: WorkspaceEntry[];
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as NodeJS.ErrnoException).code === code
  );
}

function forbiddenPath(): LimeError {
  return new LimeError("路径超出 workspace 目录范围。", {
    code: "WORKSPACE_PATH_FORBIDDEN",
    hint: "只能访问当前 Agent 的 workspace 目录内的路径。",
  });
}

function directoryNotFound(path: string): LimeError {
  return new LimeError(
    path.length === 0 ? "workspace 目录不存在。" : `目录不存在：${path}。`,
    {
      code: "WORKSPACE_DIR_NOT_FOUND",
      hint: "刷新目录树后重试。",
    },
  );
}

function readFailed(): LimeError {
  return new LimeError("读取 workspace 目录失败。", {
    code: "WORKSPACE_READ_FAILED",
    hint: "检查 workspace 目录的读取权限。",
  });
}

function normalizeRelativePath(raw: string): string[] {
  if (raw.includes("\0")) {
    throw forbiddenPath();
  }
  if (
    raw.startsWith("/") ||
    raw.startsWith("\\") ||
    isAbsolute(raw) ||
    /^[a-zA-Z]:/.test(raw)
  ) {
    throw forbiddenPath();
  }
  const segments: string[] = [];
  for (const segment of raw.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === ".." || segment.includes("\\")) {
      throw forbiddenPath();
    }
    segments.push(segment);
  }
  return segments;
}

function previewTypeFor(name: string): WorkspacePreviewType {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return "unsupported";
  const extension = name.slice(dot).toLowerCase();
  if (HTML_EXTENSIONS.has(extension)) return "html";
  if (MARKDOWN_EXTENSIONS.has(extension)) return "markdown";
  if (IMAGE_EXTENSIONS.has(extension)) return "image";
  return "unsupported";
}

function compareEntries(a: WorkspaceEntry, b: WorkspaceEntry): number {
  if (a.type !== b.type) {
    return a.type === "directory" ? -1 : 1;
  }
  const primary = nameCollator.compare(a.name, b.name);
  if (primary !== 0) return primary;
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
}

async function describeEntry(
  workspaceReal: string,
  directoryReal: string,
  parentPath: string,
  name: string,
  kind: "file" | "directory" | "symlink" | "other",
): Promise<WorkspaceEntry | null> {
  const absolute = join(directoryReal, name);
  const relativePath = parentPath.length === 0 ? name : `${parentPath}/${name}`;

  if (kind === "directory") {
    return { name, path: relativePath, type: "directory" };
  }
  if (kind === "file") {
    try {
      const info = await stat(absolute);
      return {
        name,
        path: relativePath,
        type: "file",
        size: info.size,
        previewType: previewTypeFor(name),
      };
    } catch {
      return null;
    }
  }
  if (kind !== "symlink") {
    return null;
  }

  let targetReal: string;
  try {
    targetReal = await realpath(absolute);
  } catch {
    return null;
  }
  if (!isInside(workspaceReal, targetReal)) {
    return null;
  }
  try {
    const info = await stat(targetReal);
    if (info.isDirectory()) {
      return { name, path: relativePath, type: "directory" };
    }
    if (info.isFile()) {
      return {
        name,
        path: relativePath,
        type: "file",
        size: info.size,
        previewType: previewTypeFor(basename(targetReal)),
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function listWorkspaceDirectory(
  ctx: CoreContext,
  agentId: string,
  rawPath: string,
): Promise<WorkspaceListing> {
  await loadAgent(ctx, agentId);

  const segments = normalizeRelativePath(rawPath);
  const normalized = segments.join("/");
  if (segments.some((segment) => EXCLUDED_NAMES.has(segment))) {
    throw directoryNotFound(normalized);
  }
  const workspace = workspaceDir(ctx, agentId);
  const target = resolve(workspace, ...segments);
  if (!isInside(workspace, target)) {
    throw forbiddenPath();
  }

  let workspaceReal: string;
  try {
    workspaceReal = await realpath(workspace);
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      if (segments.length === 0) {
        return { path: "", entries: [] };
      }
      throw directoryNotFound(normalized);
    }
    throw readFailed();
  }

  let agentRootReal: string;
  try {
    agentRootReal = await realpath(agentDir(ctx, agentId));
  } catch {
    throw readFailed();
  }
  if (!isInside(agentRootReal, workspaceReal)) {
    throw forbiddenPath();
  }

  let targetReal: string;
  try {
    targetReal = await realpath(target);
  } catch (error) {
    if (isErrno(error, "ENOENT") || isErrno(error, "ENOTDIR")) {
      throw directoryNotFound(normalized);
    }
    throw readFailed();
  }
  if (!isInside(workspaceReal, targetReal)) {
    throw forbiddenPath();
  }

  let targetInfo;
  try {
    targetInfo = await stat(targetReal);
  } catch (error) {
    if (isErrno(error, "ENOENT") || isErrno(error, "ENOTDIR")) {
      throw directoryNotFound(normalized);
    }
    throw readFailed();
  }
  if (!targetInfo.isDirectory()) {
    throw new LimeError("路径不是目录。", {
      code: "WORKSPACE_NOT_DIRECTORY",
      hint: "请选择一个目录再展开。",
    });
  }

  let dirents;
  try {
    dirents = await readdir(targetReal, { withFileTypes: true });
  } catch (error) {
    if (isErrno(error, "ENOENT") || isErrno(error, "ENOTDIR")) {
      throw directoryNotFound(normalized);
    }
    throw readFailed();
  }

  const resolved = await Promise.all(
    dirents
      .filter((dirent) => !EXCLUDED_NAMES.has(dirent.name))
      .map(async (dirent): Promise<WorkspaceEntry | null> => {
        const kind = dirent.isDirectory()
          ? "directory"
          : dirent.isFile()
            ? "file"
            : dirent.isSymbolicLink()
              ? "symlink"
              : "other";
        return await describeEntry(
          workspaceReal,
          targetReal,
          normalized,
          dirent.name,
          kind,
        );
      }),
  );

  const entries = resolved
    .filter((entry): entry is WorkspaceEntry => entry !== null)
    .sort(compareEntries);

  return { path: normalized, entries };
}
