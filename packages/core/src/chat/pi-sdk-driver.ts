import { LimeError, errorMessage } from "../errors.js";
import { loadPiSdk } from "./pi-sdk.js";
import type {
  ChatDriver,
  DisplayItem,
  HistoryPage,
  ReadHistoryInput,
} from "./types.js";

interface BranchEntry {
  id?: unknown;
  type?: unknown;
  timestamp?: unknown;
  message?: unknown;
}

export class PiSdkDriver implements ChatDriver {
  async readHistory(input: ReadHistoryInput): Promise<HistoryPage> {
    if (input.sessionPath === undefined) {
      return { items: [] };
    }
    const sdk = await loadPiSdk();
    let branch: unknown[];
    try {
      const manager = sdk.SessionManager.open(
        input.sessionPath,
        input.sessionDir,
        input.cwd,
      );
      branch = manager.getBranch();
    } catch (error) {
      throw new LimeError(`读取会话历史失败：${errorMessage(error)}`, {
        code: "READ_CHAT_HISTORY_FAILED",
        hint: "检查会话文件是否完整且可读。",
        cause: error,
      });
    }
    return { items: displayItemsFromBranch(branch) };
  }
}

export function displayItemsFromBranch(branch: readonly unknown[]): DisplayItem[] {
  const items: DisplayItem[] = [];
  for (const raw of branch) {
    if (!isPlainObject(raw)) continue;
    const entry = raw as BranchEntry;
    if (entry.type !== "message" || !isPlainObject(entry.message)) continue;
    const id = typeof entry.id === "string" && entry.id.length > 0
      ? entry.id
      : undefined;
    if (id === undefined) continue;
    const timestamp =
      typeof entry.timestamp === "string" && entry.timestamp.length > 0
        ? entry.timestamp
        : undefined;
    const message = entry.message;

    if (message.role === "user") {
      const text = messageText(message.content, { images: true });
      if (text.length === 0) continue;
      items.push({
        type: "user_message",
        id: `${id}:user`,
        text,
        createdAt: timestamp ?? new Date(0).toISOString(),
      });
      continue;
    }

    if (message.role === "assistant") {
      const text = messageText(message.content, { images: false });
      if (text.length === 0) continue;
      items.push({
        type: "assistant_message",
        id: `${id}:assistant`,
        text,
        ...(timestamp === undefined ? {} : { createdAt: timestamp }),
      });
    }
  }
  return items;
}

function messageText(
  content: unknown,
  options: { images: boolean },
): string {
  if (typeof content === "string") {
    return content;
  }
  if (!Array.isArray(content)) {
    return "";
  }
  const parts: string[] = [];
  for (const block of content) {
    if (!isPlainObject(block)) continue;
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    } else if (block.type === "image" && options.images) {
      parts.push("[图片]");
    }
  }
  return parts.join("\n");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
