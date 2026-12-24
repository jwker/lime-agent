<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from "vue";
import { RouterLink, useRoute, useRouter } from "vue-router";
import { ApiError, apiRequest } from "../api/client.js";
import { describeError, type ErrorDescription } from "../api/errors.js";
import { isDirectModelAgentId } from "../lib/agent-paths.js";
import {
  handleMarkdownCopyClick,
  handleMarkdownImageError,
} from "../lib/markdown-interactions.js";
import {
  extractWorkspaceMarkdownOutline,
  renderWorkspaceMarkdown,
  type WorkspaceMarkdownLinkResolution,
  type WorkspaceMarkdownOutlineEntry,
} from "../lib/markdown.js";
import type {
  AgentDetailResponse,
  PreviewTicketResponse,
  WorkspaceEntry,
  WorkspaceFileMetadataResponse,
  WorkspaceTreeResponse,
} from "../api/types.js";
import NoticeWarn from "../components/NoticeWarn.vue";

type LoadStatus = "loading" | "loaded" | "error";

interface DirectoryState {
  status: LoadStatus;
  entries: WorkspaceEntry[];
  error: ErrorDescription | null;
}

type TreeRow =
  | { kind: "entry"; entry: WorkspaceEntry; depth: number }
  | {
      kind: "status";
      state: "loading" | "empty" | "error";
      path: string;
      depth: number;
      error?: ErrorDescription;
    };

const route = useRoute();
const router = useRouter();

const AUTO_REFRESH_THROTTLE_MS = 1000;
const MARKDOWN_OUTLINE_SCROLL_OFFSET = 16;

const agentId = computed(() => {
  const raw = route.params.id;
  return Array.isArray(raw) ? (raw[0] ?? "") : (raw ?? "");
});

const agent = ref<{ id: string; name: string } | null>(null);
const agentStatus = ref<LoadStatus>("loading");
const agentError = ref<ErrorDescription | null>(null);

const directories = reactive(new Map<string, DirectoryState>());
const expanded = reactive(new Set<string>());
const selectedPath = ref<string | null>(null);
const treeOpen = ref(false);

const fileStatus = ref<"idle" | "loading" | "ready" | "error">("idle");
const fileMetadata = ref<WorkspaceFileMetadataResponse | null>(null);
const fileError = ref<ErrorDescription | null>(null);
const previewImageUrl = ref<string | null>(null);
const previewHtmlUrl = ref<string | null>(null);
const htmlViewMode = ref<"desktop" | "mobile">("desktop");
const htmlFrameKey = ref(0);
const markdownHtml = ref<string | null>(null);
const markdownOutline = ref<WorkspaceMarkdownOutlineEntry[]>([]);
const markdownOutlineOpen = ref(false);
const activeOutlineId = ref<string | null>(null);
const markdownContainer = ref<HTMLElement | null>(null);
const previewContainer = ref<HTMLElement | null>(null);
const previewNotice = ref<string | null>(null);

const EXTERNAL_HREF_PATTERN = /^(?:[a-zA-Z][a-zA-Z0-9+.-]*:|\/\/)/;

let loadGeneration = 0;
let directoryGeneration = 0;
let fileGeneration = 0;
let refreshGeneration = 0;
let previewTicketExpiresAt = 0;
let htmlReloadAttempts = 0;
let lastAutoRefreshAt: number | null = null;

const rootState = computed(() => directories.get(""));
const workspaceEmpty = computed(
  () =>
    rootState.value?.status === "loaded" &&
    rootState.value.entries.length === 0,
);
const selectedEntry = computed<WorkspaceEntry | null>(() => {
  const path = selectedPath.value;
  if (path === null) return null;
  for (const entry of collectEntries()) {
    if (entry.path === path) return entry;
  }
  return null;
});
const rows = computed<TreeRow[]>(() => {
  const result: TreeRow[] = [];
  const root = directories.get("");
  if (root === undefined || root.status !== "loaded") return result;

  const walk = (entries: WorkspaceEntry[], depth: number): void => {
    for (const entry of entries) {
      result.push({ kind: "entry", entry, depth });
      if (entry.type !== "directory" || !expanded.has(entry.path)) continue;
      const state = directories.get(entry.path);
      if (state === undefined || state.status === "loading") {
        result.push({ kind: "status", state: "loading", path: entry.path, depth: depth + 1 });
      } else if (state.status === "error") {
        result.push({
          kind: "status",
          state: "error",
          path: entry.path,
          depth: depth + 1,
          ...(state.error === null ? {} : { error: state.error }),
        });
      } else if (state.entries.length === 0) {
        result.push({ kind: "status", state: "empty", path: entry.path, depth: depth + 1 });
      } else {
        walk(state.entries, depth + 1);
      }
    }
  };
  walk(root.entries, 0);
  return result;
});

const currentPathLabel = computed(
  () => selectedPath.value ?? "未选择文件",
);

const isHtmlPreview = computed(
  () =>
    fileStatus.value === "ready" &&
    fileMetadata.value !== null &&
    fileMetadata.value.previewType === "html" &&
    previewHtmlUrl.value !== null,
);
const hasMarkdownOutline = computed(
  () =>
    fileStatus.value === "ready" &&
    markdownHtml.value !== null &&
    markdownOutline.value.length > 0,
);
const markdownOutlineRows = computed(() => {
  const entries = markdownOutline.value;
  if (entries.length === 0) return [];
  const minimumLevel = entries.reduce(
    (minimum, entry) => Math.min(minimum, entry.level),
    6,
  );
  return entries.map((entry) => ({
    ...entry,
    depth: Math.max(0, entry.level - minimumLevel),
  }));
});

function rowKey(row: TreeRow): string {
  return row.kind === "entry"
    ? `entry:${row.entry.path}`
    : `status:${row.path}:${row.state}`;
}

function collectEntries(): WorkspaceEntry[] {
  const all: WorkspaceEntry[] = [];
  for (const state of directories.values()) {
    all.push(...state.entries);
  }
  return all;
}

function treeUrl(path: string): string {
  const base = `/api/agents/${encodeURIComponent(agentId.value)}/workspace/tree`;
  return path.length === 0 ? base : `${base}?path=${encodeURIComponent(path)}`;
}

function fileUrl(path: string): string {
  const base = `/api/agents/${encodeURIComponent(agentId.value)}/workspace/file`;
  return `${base}?path=${encodeURIComponent(path)}`;
}

function previewTicketUrl(): string {
  return `/api/agents/${encodeURIComponent(agentId.value)}/workspace/preview-ticket`;
}

function previewUrlForPath(path: string): string {
  const encodedPath = path
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `/api/agents/${encodeURIComponent(agentId.value)}/workspace/preview/${encodedPath}`;
}

function relativeTargetPath(raw: string): string {
  const separator = raw.search(/[?#]/);
  return separator === -1 ? raw : raw.slice(0, separator);
}

function hasUnsafePathPrefix(path: string): boolean {
  return (
    path.length === 0 ||
    path.startsWith("/") ||
    path.includes("\\") ||
    path.includes("\0")
  );
}

function resolveWorkspacePath(
  baseFilePath: string,
  rawTarget: string,
): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawTarget);
  } catch {
    return null;
  }
  if (hasUnsafePathPrefix(decoded)) {
    return null;
  }
  const segments = baseFilePath
    .split("/")
    .slice(0, -1)
    .filter((segment) => segment.length > 0);
  for (const segment of decoded.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") {
      if (segments.length === 0) return null;
      segments.pop();
      continue;
    }
    segments.push(segment);
  }
  return segments.length === 0 ? null : segments.join("/");
}

function resolveMarkdownImageSrc(
  baseFilePath: string,
  src: string,
): string | null {
  if (
    src.length === 0 ||
    EXTERNAL_HREF_PATTERN.test(src) ||
    src.startsWith("/")
  ) {
    return null;
  }
  const resolved = resolveWorkspacePath(
    baseFilePath,
    relativeTargetPath(src),
  );
  return resolved === null ? null : previewUrlForPath(resolved);
}

function resolveMarkdownLink(
  baseFilePath: string,
  href: string,
): WorkspaceMarkdownLinkResolution {
  if (href.startsWith("#")) {
    return { kind: "anchor", href };
  }
  if (href.length === 0) {
    return { kind: "other", href };
  }
  if (EXTERNAL_HREF_PATTERN.test(href)) {
    return { kind: "external" };
  }
  if (href.startsWith("/") || href.startsWith("?")) {
    return { kind: "other", href };
  }
  const pathPart = relativeTargetPath(href);
  if (pathPart.length === 0) {
    return { kind: "other", href };
  }
  const resolved = resolveWorkspacePath(baseFilePath, pathPart);
  if (resolved === null) {
    return { kind: "other", href };
  }
  return {
    kind: "workspace",
    href: `/agents/${encodeURIComponent(agentId.value)}/files?path=${encodeURIComponent(resolved)}`,
    workspacePath: resolved,
  };
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  const rounded = value >= 10 ? Math.round(value) : Math.round(value * 10) / 10;
  return `${rounded} ${units[unitIndex]}`;
}

async function loadAgent(): Promise<void> {
  const id = agentId.value;
  const seq = ++loadGeneration;
  agentStatus.value = "loading";
  agentError.value = null;
  if (isDirectModelAgentId(id)) {
    void router.replace(`/agents/${encodeURIComponent(id)}/chat`);
    return;
  }
  try {
    const response = await apiRequest<AgentDetailResponse>(
      `/api/agents/${encodeURIComponent(id)}`,
    );
    if (seq !== loadGeneration) return;
    agent.value = { id: response.agent.config.id, name: response.agent.config.name };
    agentStatus.value = "loaded";
    await loadDirectory("");
    if (seq !== loadGeneration) return;
    await restorePathFromQuery();
  } catch (caught) {
    if (seq !== loadGeneration) return;
    agent.value = null;
    agentError.value = describeError(caught, "无法加载 Agent 详情。");
    agentStatus.value = "error";
  }
}

function removeDirectorySubtree(path: string): void {
  const prefix = `${path}/`;
  for (const key of Array.from(directories.keys())) {
    if (key === path || key.startsWith(prefix)) directories.delete(key);
  }
  for (const key of Array.from(expanded)) {
    if (key === path || key.startsWith(prefix)) expanded.delete(key);
  }
}

function pruneCollapsedDirectoryCaches(): void {
  for (const key of Array.from(directories.keys())) {
    if (key.length > 0 && !expanded.has(key)) directories.delete(key);
  }
}

function pruneRemovedChildDirectories(
  parentPath: string,
  entries: WorkspaceEntry[],
): void {
  const childDirs = new Set(
    entries
      .filter((entry) => entry.type === "directory")
      .map((entry) => entry.path),
  );
  const prefix = parentPath === "" ? "" : `${parentPath}/`;
  for (const expandedPath of Array.from(expanded)) {
    if (!expandedPath.startsWith(prefix)) continue;
    const remainder = expandedPath.slice(prefix.length);
    if (remainder.length === 0 || remainder.includes("/")) continue;
    if (!childDirs.has(expandedPath)) removeDirectorySubtree(expandedPath);
  }
}

function removeEntryFromParent(path: string): void {
  const slash = path.lastIndexOf("/");
  const parentPath = slash === -1 ? "" : path.slice(0, slash);
  const parentState = directories.get(parentPath);
  if (parentState?.status !== "loaded") return;
  directories.set(parentPath, {
    ...parentState,
    entries: parentState.entries.filter((entry) => entry.path !== path),
  });
}

async function loadDirectory(
  path: string,
  options: { refresh?: boolean } = {},
): Promise<void> {
  const current = directories.get(path);
  if (!options.refresh && current?.status === "loading") return;
  const seq = directoryGeneration;
  if (!options.refresh || current === undefined) {
    directories.set(path, { status: "loading", entries: [], error: null });
  }
  try {
    const response = await apiRequest<WorkspaceTreeResponse>(treeUrl(path));
    if (seq !== directoryGeneration) return;
    directories.set(path, {
      status: "loaded",
      entries: response.entries,
      error: null,
    });
    pruneRemovedChildDirectories(path, response.entries);
  } catch (caught) {
    if (seq !== directoryGeneration) return;
    if (
      options.refresh &&
      path.length > 0 &&
      caught instanceof ApiError &&
      caught.code === "WORKSPACE_DIR_NOT_FOUND"
    ) {
      removeDirectorySubtree(path);
      removeEntryFromParent(path);
      return;
    }
    directories.set(path, {
      status: "error",
      entries: [],
      error: describeError(caught, "目录加载失败。"),
    });
  }
}

function toggleDirectory(entry: WorkspaceEntry): void {
  if (expanded.has(entry.path)) {
    expanded.delete(entry.path);
    return;
  }
  expanded.add(entry.path);
  const state = directories.get(entry.path);
  if (state === undefined) {
    void loadDirectory(entry.path);
  }
}

function retryDirectory(path: string): void {
  void loadDirectory(path);
}

async function ensurePreviewTicket(force = false): Promise<void> {
  if (!force && previewTicketExpiresAt > Date.now()) return;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const response = await apiRequest<PreviewTicketResponse>(
      previewTicketUrl(),
      { method: "POST" },
    );
    const expiresAt = Date.parse(response.expiresAt);
    previewTicketExpiresAt = Number.isNaN(expiresAt)
      ? Date.now() + 30 * 60 * 1000
      : expiresAt;
    if (previewTicketExpiresAt > Date.now()) return;
  }
}

async function reloadHtmlPreview(): Promise<void> {
  if (previewHtmlUrl.value === null || htmlReloadAttempts >= 1) return;
  htmlReloadAttempts += 1;
  const seq = fileGeneration;
  try {
    await ensurePreviewTicket(true);
  } catch {
    return;
  }
  if (seq !== fileGeneration || previewHtmlUrl.value === null) return;
  htmlFrameKey.value += 1;
}

function describeFileError(caught: unknown): ErrorDescription {
  if (caught instanceof ApiError) {
    if (caught.code === "WORKSPACE_FILE_NOT_FOUND") {
      return { message: "文件不存在" };
    }
    if (caught.code === "WORKSPACE_PATH_FORBIDDEN") {
      return { message: "路径无效或越界" };
    }
  }
  return describeError(caught, "无法加载文件。");
}

function currentQueryPath(): string | null {
  const raw = route.query.path;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return typeof value === "string" && value.length > 0 ? value : null;
}

function isValidWorkspaceRelativePath(path: string): boolean {
  if (hasUnsafePathPrefix(path)) return false;
  return path
    .split("/")
    .every(
      (segment) =>
        segment.length > 0 && segment !== "." && segment !== "..",
    );
}

function clearPreviewContent(): void {
  fileMetadata.value = null;
  previewImageUrl.value = null;
  previewHtmlUrl.value = null;
  htmlViewMode.value = "desktop";
  markdownHtml.value = null;
  markdownOutline.value = [];
  markdownOutlineOpen.value = false;
  activeOutlineId.value = null;
}

function updateRoutePath(path: string | null): void {
  if (currentQueryPath() === path) return;
  const query = { ...route.query };
  if (path === null) {
    delete query.path;
  } else {
    query.path = path;
  }
  void router.replace({ path: route.path, query });
}

function fallbackUnselected(notice: string): void {
  fileGeneration += 1;
  selectedPath.value = null;
  treeOpen.value = false;
  fileStatus.value = "idle";
  fileError.value = null;
  clearPreviewContent();
  htmlFrameKey.value = 0;
  previewNotice.value = notice;
  updateRoutePath(null);
}

async function restorePathFromQuery(): Promise<void> {
  const path = currentQueryPath();
  if (path === null) return;
  if (!isValidWorkspaceRelativePath(path)) {
    fallbackUnselected("路径无效或越界");
    return;
  }
  selectedPath.value = path;
  previewNotice.value = null;
  await loadFile(path);
  if (selectedPath.value !== path) return;
  if (fileStatus.value === "error") {
    fallbackUnselected(fileError.value?.message ?? "无法加载文件。");
  }
}

async function refreshWorkspace(): Promise<void> {
  if (agentStatus.value !== "loaded") return;
  const seq = ++refreshGeneration;
  await loadDirectory("", { refresh: true });
  if (seq !== refreshGeneration) return;
  pruneCollapsedDirectoryCaches();

  const expandedPaths = Array.from(expanded)
    .filter((path) => path.length > 0)
    .sort(
      (left, right) =>
        left.split("/").length - right.split("/").length,
    );
  for (const path of expandedPaths) {
    if (seq !== refreshGeneration) return;
    if (!expanded.has(path)) continue;
    await loadDirectory(path, { refresh: true });
  }
  if (seq !== refreshGeneration) return;

  const path = selectedPath.value;
  if (path !== null) {
    await loadFile(path, { refresh: true });
  }
}

function handleManualRefresh(): void {
  if (agentStatus.value === "error") {
    retryAll();
    return;
  }
  void refreshWorkspace();
}

function handleAutoRefresh(): void {
  if (document.visibilityState === "hidden") return;
  if (agentStatus.value !== "loaded") return;
  const now = Date.now();
  if (
    lastAutoRefreshAt !== null &&
    now - lastAutoRefreshAt < AUTO_REFRESH_THROTTLE_MS
  ) {
    return;
  }
  lastAutoRefreshAt = now;
  void refreshWorkspace();
}

onMounted(() => {
  document.addEventListener("visibilitychange", handleAutoRefresh);
  window.addEventListener("focus", handleAutoRefresh);
  window.addEventListener("keydown", handleKeydown);
});

onBeforeUnmount(() => {
  document.removeEventListener("visibilitychange", handleAutoRefresh);
  window.removeEventListener("focus", handleAutoRefresh);
  window.removeEventListener("keydown", handleKeydown);
});

async function loadFile(
  path: string,
  options: { refresh?: boolean } = {},
): Promise<void> {
  const seq = ++fileGeneration;
  const preservePreview =
    options.refresh === true &&
    path === selectedPath.value &&
    fileStatus.value === "ready";
  const previousScrollTop = preservePreview
    ? (previewContainer.value?.scrollTop ?? 0)
    : 0;
  fileError.value = null;
  htmlReloadAttempts = 0;
  if (!preservePreview) {
    fileStatus.value = "loading";
    clearPreviewContent();
  }
  try {
    const metadata = await apiRequest<WorkspaceFileMetadataResponse>(
      fileUrl(path),
    );
    if (seq !== fileGeneration) return;
    if (
      !preservePreview ||
      metadata.status !== "ready" ||
      metadata.previewType !== fileMetadata.value?.previewType
    ) {
      clearPreviewContent();
    }
    fileMetadata.value = metadata;
    if (
      metadata.status === "ready" &&
      metadata.previewType === "markdown" &&
      typeof metadata.content === "string"
    ) {
      let needsPreviewTicket = false;
      const html = renderWorkspaceMarkdown(metadata.content, {
        resolveImageSrc: (src) => {
          const resolved = resolveMarkdownImageSrc(metadata.path, src);
          if (resolved !== null) needsPreviewTicket = true;
          return resolved;
        },
        resolveLink: (href) => resolveMarkdownLink(metadata.path, href),
      });
      if (needsPreviewTicket) {
        try {
          await ensurePreviewTicket();
        } catch {
          // 票据签发失败时仍展示 Markdown 文本，相对图片会因缺少 cookie 无法加载。
        }
        if (seq !== fileGeneration) return;
      }
      const outline = extractWorkspaceMarkdownOutline(metadata.content);
      markdownOutline.value = outline;
      if (outline.length === 0) markdownOutlineOpen.value = false;
      markdownHtml.value = html;
    } else if (
      metadata.status === "ready" &&
      metadata.previewType === "image" &&
      metadata.previewUrl !== undefined
    ) {
      await ensurePreviewTicket();
      if (seq !== fileGeneration) return;
      previewImageUrl.value = metadata.previewUrl;
    } else if (
      metadata.status === "ready" &&
      metadata.previewType === "html" &&
      metadata.previewUrl !== undefined
    ) {
      await ensurePreviewTicket();
      if (seq !== fileGeneration) return;
      previewHtmlUrl.value = metadata.previewUrl;
      htmlFrameKey.value += 1;
    }
    fileStatus.value = "ready";
    await nextTick();
    if (seq !== fileGeneration) return;
    if (preservePreview && previewContainer.value !== null) {
      previewContainer.value.scrollTop = previousScrollTop;
    }
    updateActiveOutlineHeading();
  } catch (caught) {
    if (seq !== fileGeneration) return;
    clearPreviewContent();
    fileError.value = describeFileError(caught);
    fileStatus.value = "error";
  }
}

function openWorkspacePath(path: string): void {
  selectedPath.value = path;
  previewNotice.value = null;
  treeOpen.value = false;
  updateRoutePath(path);
  void loadFile(path);
}

function selectFile(entry: WorkspaceEntry): void {
  openWorkspacePath(entry.path);
}

function retryFile(): void {
  if (selectedPath.value === null) return;
  void loadFile(selectedPath.value);
}

function findMarkdownHeadingElement(id: string): HTMLElement | null {
  const container = markdownContainer.value;
  if (container === null) return null;
  for (const element of Array.from(
    container.querySelectorAll<HTMLElement>("[id]"),
  )) {
    if (element.id === id) return element;
  }
  return null;
}

function updateActiveOutlineHeading(): void {
  const entries = markdownOutline.value;
  if (entries.length === 0) {
    activeOutlineId.value = null;
    return;
  }
  const container = previewContainer.value;
  if (container === null) {
    activeOutlineId.value = entries[0]?.id ?? null;
    return;
  }
  const threshold =
    container.getBoundingClientRect().top + MARKDOWN_OUTLINE_SCROLL_OFFSET;
  let active = entries[0]?.id ?? null;
  for (const entry of entries) {
    const element = findMarkdownHeadingElement(entry.id);
    if (element === null) continue;
    if (element.getBoundingClientRect().top <= threshold) {
      active = entry.id;
    } else {
      break;
    }
  }
  activeOutlineId.value = active;
}

function handlePreviewScroll(): void {
  if (!hasMarkdownOutline.value) return;
  updateActiveOutlineHeading();
}

function toggleMarkdownOutline(): void {
  if (!hasMarkdownOutline.value) return;
  markdownOutlineOpen.value = !markdownOutlineOpen.value;
  if (markdownOutlineOpen.value) {
    updateActiveOutlineHeading();
  }
}

function closeMarkdownOutline(): void {
  markdownOutlineOpen.value = false;
}

function selectOutlineHeading(id: string): void {
  const container = previewContainer.value;
  const heading = findMarkdownHeadingElement(id);
  if (container === null || heading === null) return;
  activeOutlineId.value = id;
  const targetTop =
    container.scrollTop
    + heading.getBoundingClientRect().top
    - container.getBoundingClientRect().top
    - MARKDOWN_OUTLINE_SCROLL_OFFSET;
  const top = Math.max(0, targetTop);
  const prefersReducedMotion =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (typeof container.scrollTo === "function") {
    container.scrollTo({
      top,
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  } else {
    container.scrollTop = top;
  }
}

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === "Escape" && markdownOutlineOpen.value) {
    closeMarkdownOutline();
  }
}

function handleMarkdownClick(event: MouseEvent): void {
  if (handleMarkdownCopyClick(event)) return;
  const target = event.target;
  if (!(target instanceof Element)) return;
  const anchor = target.closest("a");
  if (anchor === null) return;

  const workspacePath = anchor.getAttribute("data-workspace-link");
  if (workspacePath !== null && workspacePath.length > 0) {
    event.preventDefault();
    openWorkspacePath(workspacePath);
    return;
  }

  const href = anchor.getAttribute("href");
  if (href === null || !href.startsWith("#")) return;
  event.preventDefault();
  if (href.length <= 1) return;

  let sectionId = href.slice(1);
  try {
    sectionId = decodeURIComponent(sectionId);
  } catch {
    // 保留原始片段标识。
  }
  const container = markdownContainer.value;
  if (container !== null) {
    const elements = Array.from(container.querySelectorAll("[id]"));
    const section =
      elements.find((element) => element.id === sectionId) ??
      elements.find((element) => element.id === sectionId.toLowerCase());
    if (section !== undefined && typeof section.scrollIntoView === "function") {
      section.scrollIntoView({ block: "start" });
    }
  }
  if (window.location.hash !== href) {
    const base = `${window.location.pathname}${window.location.search}`;
    window.history.replaceState(window.history.state, "", `${base}${href}`);
  }
}

function resetState(): void {
  directoryGeneration += 1;
  fileGeneration += 1;
  refreshGeneration += 1;
  lastAutoRefreshAt = null;
  previewNotice.value = null;
  directories.clear();
  expanded.clear();
  selectedPath.value = null;
  treeOpen.value = false;
  fileStatus.value = "idle";
  fileError.value = null;
  clearPreviewContent();
  htmlFrameKey.value = 0;
  htmlReloadAttempts = 0;
  previewTicketExpiresAt = 0;
}

function retryAll(): void {
  resetState();
  void loadAgent();
}

watch(
  agentId,
  () => {
    if (agentId.value.length === 0) return;
    resetState();
    void loadAgent();
  },
  { immediate: true },
);
</script>

<template>
  <div class="files-page" data-files-page>
      <div v-if="agentStatus === 'error'" class="files-agent-error">
        <NoticeWarn :message="agentError?.message ?? '无法加载 Agent 详情。'" />
        <p v-if="agentError?.hint" class="page-hint">{{ agentError.hint }}</p>
        <div class="detail-actions">
          <button
            class="btn"
            type="button"
            data-retry-agent
            @click="retryAll"
          >
            重试
          </button>
          <RouterLink class="btn btn-ghost" to="/">返回列表</RouterLink>
        </div>
      </div>

      <div v-else class="files-body">
        <div
          v-if="treeOpen"
          class="files-tree-backdrop"
          data-tree-backdrop
          @click="treeOpen = false"
        ></div>

        <aside
          class="files-tree"
          :class="{ 'is-open': treeOpen }"
          data-tree-panel
          aria-label="workspace 目录"
        >
          <div class="files-tree-inner">
            <div class="files-tree-head">
              <div class="files-tree-heading">
                <span class="files-tree-title">目录</span>
                <button
                  class="btn btn-ghost btn-sm files-tree-close"
                  type="button"
                  aria-label="关闭目录"
                  data-close-tree
                  @click="treeOpen = false"
                >
                  ×
                </button>
              </div>
              <span class="files-agent-name" data-files-agent-name>
                {{ agent?.name ?? agentId }}
              </span>
              <span class="files-current-path mono" data-current-path>
                {{ currentPathLabel }}
              </span>
              <div class="files-tree-actions">
                <div
                  v-if="isHtmlPreview"
                  class="files-view-toggle"
                  data-html-view-toggle
                  role="group"
                  aria-label="HTML 预览视图"
                >
                  <button
                    class="btn btn-sm"
                    :class="{ 'is-active': htmlViewMode === 'desktop' }"
                    type="button"
                    :aria-pressed="htmlViewMode === 'desktop' ? 'true' : 'false'"
                    data-html-view-desktop
                    @click="htmlViewMode = 'desktop'"
                  >
                    桌面
                  </button>
                  <button
                    class="btn btn-sm"
                    :class="{ 'is-active': htmlViewMode === 'mobile' }"
                    type="button"
                    :aria-pressed="htmlViewMode === 'mobile' ? 'true' : 'false'"
                    data-html-view-mobile
                    @click="htmlViewMode = 'mobile'"
                  >
                    手机
                  </button>
                </div>
                <button
                  class="btn btn-primary btn-sm files-refresh-button"
                  type="button"
                  data-refresh-files
                  :disabled="agentStatus === 'loading'"
                  @click="handleManualRefresh"
                >
                  刷新
                </button>
              </div>
            </div>

          <div class="files-tree-list">
            <div v-if="agentStatus === 'loading'" class="files-tree-status" role="status">
              正在加载…
            </div>

            <div
              v-else-if="rootState?.status === 'loading' || rootState === undefined"
              class="files-tree-status"
              role="status"
            >
              正在加载目录…
            </div>

            <div
              v-else-if="rootState.status === 'error'"
              class="files-tree-status is-error"
              data-tree-error
            >
              <p>{{ rootState.error?.message ?? "目录加载失败。" }}</p>
              <button
                class="btn btn-sm"
                type="button"
                data-retry-tree
                @click="retryDirectory('')"
              >
                重试
              </button>
            </div>

            <div
              v-else-if="workspaceEmpty"
              class="files-tree-empty"
              data-empty-tree
            >
              <p>目录为空</p>
              <p class="files-tree-hint">
                让 Agent 在对话中生成文件后，这里会显示 workspace 目录的内容。
              </p>
            </div>

            <template v-else>
              <template v-for="row in rows" :key="rowKey(row)">
                <button
                  v-if="row.kind === 'entry'"
                  class="files-tree-row"
                  :class="{
                    'is-dir': row.entry.type === 'directory',
                    'is-selected':
                      row.entry.type === 'file' &&
                      row.entry.path === selectedPath,
                  }"
                  type="button"
                  :style="{ paddingLeft: `${8 + row.depth * 14}px` }"
                  v-bind="
                    row.entry.type === 'directory'
                      ? { 'data-tree-dir': row.entry.path }
                      : { 'data-tree-file': row.entry.path }
                  "
                  @click="
                    row.entry.type === 'directory'
                      ? toggleDirectory(row.entry)
                      : selectFile(row.entry)
                  "
                >
                  <span class="files-tree-caret" aria-hidden="true">{{
                    row.entry.type === "directory"
                      ? expanded.has(row.entry.path)
                        ? "▾"
                        : "▸"
                      : ""
                  }}</span>
                  <span class="files-tree-name">{{ row.entry.name }}</span>
                </button>
                <div
                  v-else
                  class="files-tree-status"
                  :class="{ 'is-error': row.state === 'error' }"
                  :data-tree-status="row.state"
                  :style="{ paddingLeft: `${8 + row.depth * 14}px` }"
                >
                  <template v-if="row.state === 'loading'">加载中…</template>
                  <template v-else-if="row.state === 'empty'">空目录</template>
                  <template v-else>
                    <span>{{ row.error?.message ?? "目录加载失败。" }}</span>
                    <button
                      class="btn btn-sm"
                      type="button"
                      :data-retry-dir="row.path"
                      @click="retryDirectory(row.path)"
                    >
                      重试
                    </button>
                  </template>
                </div>
              </template>
            </template>
            </div>
          </div>
        </aside>

        <section
          class="files-main"
          :class="{
            'is-outline-open': markdownOutlineOpen && hasMarkdownOutline,
          }"
        >
          <button
            class="files-dir-toggle"
            type="button"
            data-toggle-tree
            :aria-expanded="treeOpen ? 'true' : 'false'"
            aria-label="打开目录"
            @click="treeOpen = !treeOpen"
          >
            目录
          </button>
          <button
            v-if="hasMarkdownOutline"
            class="files-outline-toggle"
            :class="{ 'is-active': markdownOutlineOpen }"
            type="button"
            data-outline-toggle
            aria-label="文档大纲"
            aria-controls="files-outline-drawer"
            :aria-expanded="markdownOutlineOpen ? 'true' : 'false'"
            @click="toggleMarkdownOutline"
          >
            大纲
          </button>
          <div
            v-if="markdownOutlineOpen && hasMarkdownOutline"
            class="files-outline-backdrop"
            data-outline-backdrop
            @click="closeMarkdownOutline"
          ></div>
          <aside
            v-if="markdownOutlineOpen && hasMarkdownOutline"
            id="files-outline-drawer"
            class="files-outline-drawer"
            data-outline-panel
            aria-label="文档大纲"
          >
            <div class="files-outline-head">
              <span class="files-outline-title">文档大纲</span>
              <button
                class="files-outline-close"
                type="button"
                data-close-outline
                aria-label="关闭文档大纲"
                @click="closeMarkdownOutline"
              >
                ×
              </button>
            </div>
            <nav class="files-outline-list">
              <button
                v-for="entry in markdownOutlineRows"
                :key="entry.id"
                class="files-outline-item"
                :class="{ 'is-active': entry.id === activeOutlineId }"
                :style="{ paddingLeft: `${14 + entry.depth * 14}px` }"
                type="button"
                :data-outline-item="entry.id"
                :aria-current="
                  entry.id === activeOutlineId ? 'location' : undefined
                "
                @click="selectOutlineHeading(entry.id)"
              >
                {{ entry.text }}
              </button>
            </nav>
          </aside>
          <div
            ref="previewContainer"
            class="files-preview"
            :class="{ 'is-html-preview': isHtmlPreview }"
            data-preview
            @scroll.passive="handlePreviewScroll"
          >
          <div
            v-if="selectedPath === null"
            class="files-preview-placeholder"
          >
            <p
              v-if="previewNotice !== null"
              class="files-preview-notice"
              role="alert"
              data-preview-notice
            >
              {{ previewNotice }}
            </p>
            <p v-else>从左侧目录树选择文件查看预览。</p>
            <p v-if="workspaceEmpty" class="files-tree-hint">
              workspace 目录为空，让 Agent 在对话中生成文件后再来查看。
            </p>
          </div>
          <div
            v-else-if="fileStatus === 'loading' || fileStatus === 'idle'"
            class="files-preview-placeholder"
            role="status"
          >
            正在加载文件…
          </div>
          <div
            v-else-if="fileStatus === 'error'"
            class="files-preview-placeholder"
            data-preview-error
          >
            <p>{{ fileError?.message ?? "无法加载文件。" }}</p>
            <p v-if="fileError?.hint" class="files-tree-hint">
              {{ fileError.hint }}
            </p>
            <button
              class="btn btn-sm"
              type="button"
              data-retry-file
              @click="retryFile"
            >
              重试
            </button>
          </div>
          <div
            v-else-if="fileMetadata !== null && fileMetadata.status === 'unsupported'"
            class="files-preview-placeholder"
            data-preview-unsupported
          >
            <p class="files-preview-name">{{ fileMetadata.name }}</p>
            <p class="files-preview-size mono" data-file-size>
              {{ formatFileSize(fileMetadata.size) }}
            </p>
            <p>暂不支持预览</p>
          </div>
          <div
            v-else-if="fileMetadata !== null && fileMetadata.status === 'too_large'"
            class="files-preview-placeholder"
            data-preview-too-large
          >
            <p class="files-preview-name">{{ fileMetadata.name }}</p>
            <p class="files-preview-size mono" data-file-size>
              {{ formatFileSize(fileMetadata.size) }}
            </p>
            <p>文件过大</p>
          </div>
          <div
            v-else-if="
              fileMetadata !== null &&
              previewHtmlUrl !== null &&
              isHtmlPreview
            "
            class="files-preview-html"
            :class="{
              'is-desktop': htmlViewMode === 'desktop',
              'is-mobile': htmlViewMode === 'mobile',
            }"
            :data-html-view="htmlViewMode"
            :data-html-view-width="htmlViewMode === 'mobile' ? '390' : 'full'"
            data-preview-html-wrap
          >
            <div class="files-html-device" data-html-device>
              <iframe
                :key="htmlFrameKey"
                class="files-html-frame"
                :src="previewHtmlUrl"
                :title="fileMetadata.name"
                sandbox="allow-scripts allow-forms allow-modals allow-popups"
                data-preview-html
                @error="reloadHtmlPreview"
              ></iframe>
            </div>
          </div>
          <div
            v-else-if="
              fileMetadata !== null &&
              fileMetadata.previewType === 'image' &&
              previewImageUrl !== null
            "
            class="files-preview-image-wrap"
            data-preview-image-wrap
          >
            <img
              class="files-preview-image"
              :src="previewImageUrl"
              :alt="fileMetadata.name"
              data-preview-image
            />
          </div>
          <div
            v-else-if="
              fileMetadata !== null &&
              fileMetadata.previewType === 'markdown' &&
              markdownHtml !== null
            "
            ref="markdownContainer"
            class="files-markdown"
            data-preview-markdown
            @click="handleMarkdownClick"
            @error.capture="handleMarkdownImageError"
            v-html="markdownHtml"
          ></div>
          <div
            v-else-if="fileMetadata !== null"
            class="files-preview-placeholder"
          >
            <p class="files-preview-name">{{ fileMetadata.name }}</p>
            <p class="files-preview-path mono">{{ fileMetadata.path }}</p>
          </div>
          </div>
        </section>
      </div>
  </div>
</template>
