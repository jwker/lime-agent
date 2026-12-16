export function formatToolValue(value: unknown): string {
  if (value === undefined) return "";
  if (typeof value === "string") return value;
  try {
    const formatted = JSON.stringify(value, null, 2);
    return formatted === undefined ? String(value) : formatted;
  } catch {
    return String(value);
  }
}

export function formatToolOutput(value: unknown): string {
  if (typeof value === "string") return value;
  if (isPlainObject(value) && "content" in value) {
    return formatContent(value.content);
  }
  if (Array.isArray(value)) {
    return formatContent(value);
  }
  return formatToolValue(value);
}

export function formatMessageText(
  content: unknown,
  options: { images: boolean },
): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return formatBlocks(content, options.images);
}

function formatContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return formatToolValue(content);
  return formatBlocks(content, true);
}

function formatBlocks(blocks: unknown[], images: boolean): string {
  const parts: string[] = [];
  for (const block of blocks) {
    if (typeof block === "string") {
      parts.push(block);
      continue;
    }
    if (!isPlainObject(block)) continue;
    if (block.type === "text" && typeof block.text === "string") {
      parts.push(block.text);
    } else if (block.type === "image" && images) {
      parts.push("[图片]");
    }
  }
  return parts.join("\n");
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
