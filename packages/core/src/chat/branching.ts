import type {
  SessionEntry,
  SessionManager,
  SessionTreeNode,
} from "@earendil-works/pi-coding-agent";
import { formatMessageText, formatToolOutput, formatToolValue } from "./pi-sdk-format.js";
import type { ChatTreeNode, ChatTreeNodeKind, ChatTreeResult } from "./types.js";

export const BRANCH_LEAF_MARKER = "lime.branch_leaf";

const TREE_PREVIEW_MAX_LENGTH = 500;

type RawEntry = {
  id: string;
  parentId: string | null;
  type: string;
  timestamp?: string;
  [key: string]: unknown;
};

type VisibleNode = ChatTreeNode;

export function isBranchLeafMarker(entry: SessionEntry | undefined): boolean {
  if (entry === undefined) return false;
  return entry.type === "custom" && entry.customType === BRANCH_LEAF_MARKER;
}

export function effectiveLeafId(manager: SessionManager): string | null {
  let current = manager.getLeafId();
  const seen = new Set<string>();
  while (current !== null) {
    if (seen.has(current)) return null;
    seen.add(current);
    const entry = manager.getEntry(current);
    if (entry === undefined) return null;
    if (isHiddenLeafEntry(entry)) {
      current = entry.parentId;
      continue;
    }
    return current;
  }
  return null;
}

function isHiddenLeafEntry(entry: SessionEntry): boolean {
  if (isBranchLeafMarker(entry)) return true;
  if (entry.type === "branch_summary" || entry.type === "compaction") {
    return false;
  }
  if (entry.type === "message") {
    const raw = entry as unknown as RawEntry;
    const message = raw.message;
    if (!isObject(message)) return true;
    return (
      message.role !== "user" &&
      message.role !== "assistant" &&
      message.role !== "toolResult"
    );
  }
  return true;
}

export function setEffectiveLeaf(
  manager: SessionManager,
  targetLeafId: string | null,
): void {
  const rawLeafId = manager.getLeafId();
  if (targetLeafId === null) {
    if (rawLeafId === null) return;
    const rawEntry = manager.getEntry(rawLeafId);
    if (
      rawEntry !== undefined &&
      isBranchLeafMarker(rawEntry) &&
      rawEntry.parentId === null
    ) {
      return;
    }
    manager.resetLeaf();
    manager.appendCustomEntry(BRANCH_LEAF_MARKER, { targetId: null });
    return;
  }

  if (rawLeafId === targetLeafId) return;
  if (rawLeafId !== null) {
    const rawEntry = manager.getEntry(rawLeafId);
    if (
      rawEntry !== undefined &&
      isBranchLeafMarker(rawEntry) &&
      rawEntry.parentId === targetLeafId
    ) {
      return;
    }
  }
  manager.branch(targetLeafId);
  manager.appendCustomEntry(BRANCH_LEAF_MARKER, { targetId: targetLeafId });
}

export function resolveNavigationTarget(entry: SessionEntry): {
  leafId: string | null;
  editorText?: string;
} {
  const raw = entry as unknown as RawEntry;
  if (raw.type === "message") {
    const message = raw.message;
    if (isObject(message) && message.role === "user") {
      const text = formatMessageText(message.content, { images: true });
      return {
        leafId: raw.parentId,
        ...(text.length === 0 ? {} : { editorText: text }),
      };
    }
  }
  return { leafId: raw.id };
}

export function isConversationEntry(entry: unknown): boolean {
  if (!isObject(entry)) return false;
  if (entry.type !== "message" || !isObject(entry.message)) return false;
  return entry.message.role === "user" || entry.message.role === "assistant";
}

export function createBranchedSessionAt(
  manager: SessionManager,
  leafId: string,
  sessionName: string,
): { sessionPath: string; sessionId: string } {
  const sessionPath = manager.createBranchedSession(leafId);
  if (sessionPath === undefined) {
    throw new Error("Failed to create branched session.");
  }
  manager.appendSessionInfo(sessionName);
  return { sessionPath, sessionId: manager.getSessionId() };
}

export function buildChatTree(
  manager: SessionManager,
  options: { showProcess: boolean },
): ChatTreeResult {
  const activeLeafId = effectiveLeafId(manager);
  const activeEntryIds = new Set<string>();
  let cursor = manager.getLeafId();
  while (cursor !== null) {
    if (activeEntryIds.has(cursor)) break;
    activeEntryIds.add(cursor);
    const entry = manager.getEntry(cursor);
    cursor = entry?.parentId ?? null;
  }

  const visibleForest: VisibleNode[] = [];
  for (const root of manager.getTree()) {
    visibleForest.push(
      ...projectTreeNode(root, activeEntryIds, activeLeafId, options.showProcess),
    );
  }

  return { roots: visibleForest, activeLeafId };
}

function projectTreeNode(
  node: SessionTreeNode,
  activeEntryIds: ReadonlySet<string>,
  activeLeafId: string | null,
  showProcess: boolean,
): VisibleNode[] {
  const children = node.children.flatMap((child) =>
    projectTreeNode(child, activeEntryIds, activeLeafId, showProcess),
  );
  const entry = node.entry as unknown as RawEntry;
  const visible = makeVisibleNode(entry, activeEntryIds, activeLeafId);
  if (visible === null) return children;
  if (!showProcess && isProcessKind(visible.kind)) {
    return children;
  }
  visible.children = children;
  return [visible];
}

function isProcessKind(kind: ChatTreeNodeKind): boolean {
  return kind === "process" || kind === "compaction";
}

function makeVisibleNode(
  entry: RawEntry,
  activeEntryIds: ReadonlySet<string>,
  activeLeafId: string | null,
): VisibleNode | null {
  const base = {
    entryId: entry.id,
    isActive: activeEntryIds.has(entry.id),
    isCurrent: activeLeafId === entry.id,
    children: [] as VisibleNode[],
  };
  const createdAt =
    typeof entry.timestamp === "string" && entry.timestamp.length > 0
      ? entry.timestamp
      : undefined;

  if (entry.type === "branch_summary") {
    const summary = typeof entry.summary === "string" ? entry.summary : "";
    return {
      ...base,
      kind: "branch_summary",
      title: "分支摘要",
      text: truncatePreview(summary),
      ...(createdAt === undefined ? {} : { createdAt }),
    };
  }

  if (entry.type === "compaction") {
    const summary = typeof entry.summary === "string" ? entry.summary : "";
    return {
      ...base,
      kind: "compaction",
      title: "上下文压缩",
      text: truncatePreview(summary),
      ...(createdAt === undefined ? {} : { createdAt }),
    };
  }

  if (entry.type !== "message" || !isObject(entry.message)) {
    return null;
  }
  const message = entry.message;
  if (message.role === "user") {
    const text = formatMessageText(message.content, { images: true });
    if (text.length === 0) return null;
    return {
      ...base,
      kind: "user_message",
      text: truncatePreview(text),
      ...(createdAt === undefined ? {} : { createdAt }),
    };
  }

  if (message.role === "assistant") {
    const text = formatMessageText(message.content, { images: true }).trim();
    if (text.length > 0) {
      return {
        ...base,
        kind: "assistant_message",
        text: truncatePreview(text),
        ...(createdAt === undefined ? {} : { createdAt }),
      };
    }
    const blocks = Array.isArray(message.content) ? message.content : [];
    const thinkingBlock = blocks.find(
      (block): block is Record<string, unknown> =>
        isObject(block) &&
        block.type === "thinking" &&
        typeof block.thinking === "string" &&
        block.thinking.length > 0,
    );
    if (thinkingBlock !== undefined) {
      return {
        ...base,
        kind: "process",
        title: "思考",
        text: truncatePreview(String(thinkingBlock.thinking)),
        ...(createdAt === undefined ? {} : { createdAt }),
      };
    }
    const toolCallBlock = blocks.find(
      (block): block is Record<string, unknown> =>
        isObject(block) && block.type === "toolCall",
    );
    if (toolCallBlock !== undefined) {
      const name =
        typeof toolCallBlock.name === "string" && toolCallBlock.name.length > 0
          ? toolCallBlock.name
          : "工具调用";
      return {
        ...base,
        kind: "process",
        title: name,
        text: truncatePreview(formatToolValue(toolCallBlock.arguments)),
        ...(createdAt === undefined ? {} : { createdAt }),
      };
    }
    if (typeof message.errorMessage === "string" && message.errorMessage.length > 0) {
      return {
        ...base,
        kind: "assistant_message",
        title: "回复失败",
        text: truncatePreview(message.errorMessage),
        ...(createdAt === undefined ? {} : { createdAt }),
      };
    }
    return null;
  }

  if (message.role === "toolResult") {
    const name =
      typeof message.toolName === "string" && message.toolName.length > 0
        ? message.toolName
        : "工具结果";
    const output = formatToolOutput({ content: message.content });
    return {
      ...base,
      kind: "process",
      title: name,
      text: truncatePreview(output),
      ...(createdAt === undefined ? {} : { createdAt }),
    };
  }
  return null;
}

function truncatePreview(text: string): string {
  const chars = [...text.trim()];
  if (chars.length <= TREE_PREVIEW_MAX_LENGTH) return chars.join("");
  return `${chars.slice(0, TREE_PREVIEW_MAX_LENGTH).join("")}…`;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function branchSessionName(base: string, suffix: string): string {
  const normalized = base.replace(/\s+/gu, " ").trim() || base;
  const maxBaseLength = Math.max(1, 80 - [...suffix].length);
  const chars = [...normalized];
  const truncated =
    chars.length > maxBaseLength
      ? chars.slice(0, maxBaseLength).join("").trimEnd()
      : normalized;
  return `${truncated}${suffix}`;
}
