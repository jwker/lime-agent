import type { Stats } from "node:fs";
import { open, readdir, realpath, stat, type FileHandle } from "node:fs/promises";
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

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".htm": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/markdown; charset=utf-8",
  ".markdown": "text/markdown; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".pdf": "application/pdf",
};

export const TEXT_PREVIEW_MAX_BYTES = 2 * 1024 * 1024;
export const ASSET_PREVIEW_MAX_BYTES = 10 * 1024 * 1024;
export const PREVIEW_CONTENT_SECURITY_POLICY =
  "sandbox allow-scripts allow-forms allow-modals allow-popups";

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

export type WorkspaceFileStatus = "ready" | "unsupported" | "too_large";

export interface WorkspaceFileMetadata {
  path: string;
  name: string;
  size: number;
  previewType: WorkspacePreviewType;
  status: WorkspaceFileStatus;
  previewUrl?: string;
  limitBytes?: number;
  content?: string;
}

export interface WorkspacePreviewFile {
  size: number;
  contentType: string;
  body: Buffer;
}

interface ResolvedWorkspaceTarget {
  normalized: string;
  workspaceReal: string;
  targetReal: string;
  info: Stats;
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

function fileNotFound(path: string): LimeError {
  return new LimeError(
    path.length === 0 ? "文件不存在。" : `文件不存在：${path}。`,
    {
      code: "WORKSPACE_FILE_NOT_FOUND",
      hint: "刷新目录树后重试。",
    },
  );
}

function notAFile(): LimeError {
  return new LimeError("路径不是文件。", {
    code: "WORKSPACE_NOT_FILE",
    hint: "请选择 workspace 目录中的文件。",
  });
}

function readFailed(): LimeError {
  return new LimeError("读取 workspace 目录失败。", {
    code: "WORKSPACE_READ_FAILED",
    hint: "检查 workspace 目录的读取权限。",
  });
}

function previewTooLarge(): LimeError {
  return new LimeError("文件过大，无法预览。", {
    code: "WORKSPACE_FILE_TOO_LARGE",
    hint: "缩小文件大小后再预览。",
  });
}

function unsupportedPreview(): LimeError {
  return new LimeError("不支持预览该文件类型。", {
    code: "WORKSPACE_PREVIEW_UNSUPPORTED",
    hint: "该文件仅供下载或在外部工具中查看。",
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

function contentTypeFor(name: string): string | undefined {
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return undefined;
  return CONTENT_TYPES[name.slice(dot).toLowerCase()];
}

function encodePathSegments(path: string): string {
  return path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
}

function previewUrlFor(agentId: string, path: string): string {
  return `/api/agents/${encodeURIComponent(agentId)}/workspace/preview/${encodePathSegments(path)}`;
}

function displayName(normalized: string): string {
  const segments = normalized.split("/");
  return segments[segments.length - 1] ?? "";
}

async function resolveWorkspaceTarget(
  ctx: CoreContext,
  agentId: string,
  rawPath: string,
  missing: (path: string) => LimeError,
  allowMissingRoot = false,
): Promise<ResolvedWorkspaceTarget | null> {
  await loadAgent(ctx, agentId);

  const segments = normalizeRelativePath(rawPath);
  const normalized = segments.join("/");
  if (segments.some((segment) => EXCLUDED_NAMES.has(segment))) {
    throw missing(normalized);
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
      if (allowMissingRoot && segments.length === 0) return null;
      throw missing(normalized);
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
      throw missing(normalized);
    }
    throw readFailed();
  }
  if (!isInside(workspaceReal, targetReal)) {
    throw forbiddenPath();
  }

  let info: Stats;
  try {
    info = await stat(targetReal);
  } catch (error) {
    if (isErrno(error, "ENOENT") || isErrno(error, "ENOTDIR")) {
      throw missing(normalized);
    }
    throw readFailed();
  }

  return { normalized, workspaceReal, targetReal, info };
}

async function resolveWorkspaceFile(
  ctx: CoreContext,
  agentId: string,
  rawPath: string,
): Promise<ResolvedWorkspaceTarget> {
  const target = await resolveWorkspaceTarget(ctx, agentId, rawPath, fileNotFound);
  if (target === null) {
    throw fileNotFound("");
  }
  if (!target.info.isFile()) {
    throw notAFile();
  }
  return target;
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
  const target = await resolveWorkspaceTarget(
    ctx,
    agentId,
    rawPath,
    directoryNotFound,
    true,
  );
  if (target === null) {
    return { path: "", entries: [] };
  }
  if (!target.info.isDirectory()) {
    throw new LimeError("路径不是目录。", {
      code: "WORKSPACE_NOT_DIRECTORY",
      hint: "请选择一个目录再展开。",
    });
  }

  let dirents;
  try {
    dirents = await readdir(target.targetReal, { withFileTypes: true });
  } catch (error) {
    if (isErrno(error, "ENOENT") || isErrno(error, "ENOTDIR")) {
      throw directoryNotFound(target.normalized);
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
          target.workspaceReal,
          target.targetReal,
          target.normalized,
          dirent.name,
          kind,
        );
      }),
  );

  const entries = resolved
    .filter((entry): entry is WorkspaceEntry => entry !== null)
    .sort(compareEntries);

  return { path: target.normalized, entries };
}

async function readWorkspaceFileWithinLimit(
  target: ResolvedWorkspaceTarget,
  limitBytes: number,
): Promise<Buffer | null> {
  let handle: FileHandle;
  try {
    handle = await open(target.targetReal, "r");
  } catch (error) {
    if (isErrno(error, "ENOENT") || isErrno(error, "ENOTDIR")) {
      throw fileNotFound(target.normalized);
    }
    throw readFailed();
  }
  try {
    const chunks: Buffer[] = [];
    let total = 0;
    while (total <= limitBytes) {
      const remaining = limitBytes + 1 - total;
      const chunk = Buffer.alloc(remaining);
      const { bytesRead } = await handle.read(chunk, 0, remaining, null);
      if (bytesRead === 0) {
        return Buffer.concat(chunks, total);
      }
      total += bytesRead;
      if (total > limitBytes) return null;
      chunks.push(chunk.subarray(0, bytesRead));
    }
    return null;
  } catch {
    throw readFailed();
  } finally {
    await handle.close().catch(() => {});
  }
}

export async function getWorkspaceFileMetadata(
  ctx: CoreContext,
  agentId: string,
  rawPath: string,
): Promise<WorkspaceFileMetadata> {
  const target = await resolveWorkspaceFile(ctx, agentId, rawPath);

  const path = target.normalized;
  const name = displayName(path);
  const previewType = previewTypeFor(basename(target.targetReal));
  const size = target.info.size;
  const base = { path, name, size, previewType };

  if (previewType === "unsupported") {
    return { ...base, status: "unsupported" };
  }
  const limitBytes =
    previewType === "markdown" ? TEXT_PREVIEW_MAX_BYTES : ASSET_PREVIEW_MAX_BYTES;
  if (size > limitBytes) {
    return { ...base, status: "too_large", limitBytes };
  }
  if (previewType === "markdown") {
    const body = await readWorkspaceFileWithinLimit(target, limitBytes);
    if (body === null) {
      return { ...base, status: "too_large", limitBytes };
    }
    return { ...base, status: "ready", content: body.toString("utf8") };
  }
  if (previewType === "image" || previewType === "html") {
    return {
      ...base,
      status: "ready",
      previewUrl: previewUrlFor(agentId, path),
    };
  }
  return { ...base, status: "ready" };
}

export async function readWorkspacePreviewFile(
  ctx: CoreContext,
  agentId: string,
  rawPath: string,
): Promise<WorkspacePreviewFile> {
  const target = await resolveWorkspaceFile(ctx, agentId, rawPath);
  const targetName = basename(target.targetReal);
  const contentType = contentTypeFor(targetName);
  if (contentType === undefined) {
    throw unsupportedPreview();
  }
  const limitBytes =
    previewTypeFor(targetName) === "markdown"
      ? TEXT_PREVIEW_MAX_BYTES
      : ASSET_PREVIEW_MAX_BYTES;
  if (target.info.size > limitBytes) {
    throw previewTooLarge();
  }

  const body = await readWorkspaceFileWithinLimit(target, limitBytes);
  if (body === null) {
    throw previewTooLarge();
  }

  return {
    size: body.byteLength,
    contentType,
    body,
  };
}

export function workspacePreviewRelativePath(requestUrl: string): string {
  const pathname = new URL(requestUrl).pathname;
  const marker = "/workspace/preview/";
  const index = pathname.indexOf(marker);
  const encoded = index === -1 ? "" : pathname.slice(index + marker.length);
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw forbiddenPath();
  }
}
