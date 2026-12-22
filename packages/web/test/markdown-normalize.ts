import type { Token } from "markdown-it";

export type TableAlign = "left" | "center" | "right" | null;

export type MarkdownInline =
  | { type: "text"; text: string }
  | { type: "softBreak" }
  | { type: "hardBreak" }
  | { type: "code"; text: string }
  | { type: "emphasis"; content: MarkdownInline[] }
  | { type: "strong"; content: MarkdownInline[] }
  | { type: "strikethrough"; content: MarkdownInline[] }
  | {
      type: "link";
      content: MarkdownInline[];
      destination: string;
      title?: string;
    }
  | { type: "image"; alt: MarkdownInline[]; source: string; title?: string };

export interface MarkdownListItem {
  content: MarkdownInline[];
  children: MarkdownBlock[];
}

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; content: MarkdownInline[] }
  | { type: "paragraph"; content: MarkdownInline[] }
  | { type: "list"; kind: "unordered"; items: MarkdownListItem[] }
  | { type: "list"; kind: "ordered"; start: number; items: MarkdownListItem[] }
  | { type: "blockquote"; blocks: MarkdownBlock[] }
  | { type: "codeBlock"; language: string | null; code: string }
  | { type: "thematicBreak" }
  | {
      type: "table";
      align: TableAlign[];
      header: MarkdownInline[][];
      rows: MarkdownInline[][][];
    };

export interface MarkdownParityCase {
  id: string;
  name: string;
  markdown: string;
  blocks: MarkdownBlock[];
}

export interface MarkdownParityFixture {
  version: number;
  cases: MarkdownParityCase[];
}

type Wrapper =
  | { type: "emphasis"; content: MarkdownInline[] }
  | { type: "strong"; content: MarkdownInline[] }
  | { type: "strikethrough"; content: MarkdownInline[] }
  | {
      type: "link";
      content: MarkdownInline[];
      destination: string;
      title?: string;
    };

function getStringAttr(token: Token, name: string): string | null {
  const value = token.attrGet(name);
  return value === null ? null : String(value);
}

function normalizeInlineTokens(tokens: Token[]): MarkdownInline[] {
  const root: MarkdownInline[] = [];
  const stack: Wrapper[] = [];
  const current = (): MarkdownInline[] =>
    stack.length > 0 ? stack[stack.length - 1]!.content : root;

  const push = (node: MarkdownInline): void => {
    const target = current();
    if (node.type === "text") {
      if (node.text.length === 0) return;
      const last = target[target.length - 1];
      if (last?.type === "text") {
        last.text += node.text;
        return;
      }
    }
    target.push(node);
  };

  for (const token of tokens) {
    switch (token.type) {
      case "text":
        push({ type: "text", text: token.content });
        break;
      case "softbreak":
        push({ type: "softBreak" });
        break;
      case "hardbreak":
        push({ type: "hardBreak" });
        break;
      case "code_inline":
        push({ type: "code", text: token.content });
        break;
      case "em_open":
        stack.push({ type: "emphasis", content: [] });
        break;
      case "strong_open":
        stack.push({ type: "strong", content: [] });
        break;
      case "s_open":
        stack.push({ type: "strikethrough", content: [] });
        break;
      case "link_open": {
        const destination = getStringAttr(token, "href") ?? "";
        const title = getStringAttr(token, "title");
        stack.push(
          title === null
            ? { type: "link", content: [], destination }
            : { type: "link", content: [], destination, title },
        );
        break;
      }
      case "em_close":
      case "strong_close":
      case "s_close":
      case "link_close": {
        const wrapper = stack.pop();
        if (wrapper === undefined) {
          throw new Error(`Unbalanced inline token: ${token.type}`);
        }
        push(wrapper);
        break;
      }
      case "image": {
        const source = getStringAttr(token, "src") ?? "";
        const title = getStringAttr(token, "title");
        const image: MarkdownInline = {
          type: "image",
          alt: normalizeInlineTokens(token.children ?? []),
          source,
          ...(title === null ? {} : { title }),
        };
        push(image);
        break;
      }
      default:
        throw new Error(`Unsupported markdown-it inline token: ${token.type}`);
    }
  }

  if (stack.length > 0) {
    throw new Error("Unclosed markdown-it inline token");
  }
  return root;
}

function normalizeCode(content: string): string {
  return content.replace(/\r\n?/g, "\n").replace(/\n$/, "");
}

function parseTableAlign(style: string | null): TableAlign {
  if (style === null) return null;
  const match = /text-align:\s*(left|center|right)/.exec(style);
  const value = match?.[1];
  return value === "left" || value === "center" || value === "right"
    ? value
    : null;
}

function parseTableCell(
  tokens: Token[],
  start: number,
  closeType: "th_close" | "td_close",
): { content: MarkdownInline[]; next: number } {
  const content: MarkdownInline[] = [];
  let index = start;
  while (index < tokens.length && tokens[index]!.type !== closeType) {
    const token = tokens[index]!;
    if (token.type !== "inline") {
      throw new Error(`Unsupported markdown-it table cell token: ${token.type}`);
    }
    content.push(...normalizeInlineTokens(token.children ?? []));
    index += 1;
  }
  if (tokens[index]?.type !== closeType) {
    throw new Error(`Missing ${closeType} in markdown-it table`);
  }
  return { content, next: index + 1 };
}

function parseTable(
  tokens: Token[],
  start: number,
): {
  block: Extract<MarkdownBlock, { type: "table" }>;
  next: number;
} {
  const align: TableAlign[] = [];
  const header: MarkdownInline[][] = [];
  const rows: MarkdownInline[][][] = [];
  let inHead = false;
  let currentRow: MarkdownInline[][] | null = null;
  let index = start + 1;

  while (index < tokens.length && tokens[index]!.type !== "table_close") {
    const token = tokens[index]!;
    switch (token.type) {
      case "thead_open":
        inHead = true;
        index += 1;
        break;
      case "thead_close":
        inHead = false;
        index += 1;
        break;
      case "tbody_open":
      case "tbody_close":
        index += 1;
        break;
      case "tr_open":
        currentRow = [];
        index += 1;
        break;
      case "tr_close": {
        if (currentRow === null) {
          throw new Error("markdown-it table row closed without opening");
        }
        if (inHead) {
          header.splice(0, header.length, ...currentRow);
        } else {
          rows.push(currentRow);
        }
        currentRow = null;
        index += 1;
        break;
      }
      case "th_open":
      case "td_open": {
        if (currentRow === null) {
          throw new Error("markdown-it table cell outside row");
        }
        if (token.type === "th_open") {
          align.push(parseTableAlign(getStringAttr(token, "style")));
        }
        const cell = parseTableCell(
          tokens,
          index + 1,
          token.type === "th_open" ? "th_close" : "td_close",
        );
        currentRow.push(cell.content);
        index = cell.next;
        break;
      }
      default:
        throw new Error(`Unsupported markdown-it table token: ${token.type}`);
    }
  }

  if (tokens[index]?.type !== "table_close") {
    throw new Error("Missing table_close in markdown-it table");
  }
  return {
    block: { type: "table", align, header, rows },
    next: index + 1,
  };
}

function toListItem(blocks: MarkdownBlock[]): MarkdownListItem {
  const first = blocks[0];
  if (first?.type === "paragraph") {
    return { content: first.content, children: blocks.slice(1) };
  }
  return { content: [], children: blocks };
}

function parseList(
  tokens: Token[],
  start: number,
  ordered: boolean,
): {
  block: Extract<MarkdownBlock, { type: "list" }>;
  next: number;
} {
  const open = tokens[start]!;
  const closeType = ordered ? "ordered_list_close" : "bullet_list_close";
  const items: MarkdownListItem[] = [];
  let index = start + 1;

  while (index < tokens.length && tokens[index]!.type !== closeType) {
    if (tokens[index]!.type !== "list_item_open") {
      throw new Error(
        `Unexpected markdown-it list token: ${tokens[index]!.type}`,
      );
    }
    const item = parseBlocksUntil(
      tokens,
      index + 1,
      new Set(["list_item_close"]),
    );
    if (tokens[item.next]?.type !== "list_item_close") {
      throw new Error("Missing list_item_close in markdown-it list");
    }
    items.push(toListItem(item.blocks));
    index = item.next + 1;
  }

  if (tokens[index]?.type !== closeType) {
    throw new Error(`Missing ${closeType} in markdown-it list`);
  }
  if (ordered) {
    const rawStart = getStringAttr(open, "start");
    const startNumber = rawStart === null ? 1 : Number(rawStart);
    return {
      block: { type: "list", kind: "ordered", start: startNumber, items },
      next: index + 1,
    };
  }
  return {
    block: { type: "list", kind: "unordered", items },
    next: index + 1,
  };
}

function parseBlock(
  tokens: Token[],
  start: number,
): { block: MarkdownBlock; next: number } {
  const token = tokens[start]!;
  switch (token.type) {
    case "heading_open": {
      const inline = tokens[start + 1];
      if (inline?.type !== "inline" || tokens[start + 2]?.type !== "heading_close") {
        throw new Error("Malformed markdown-it heading");
      }
      const level = Number(token.tag.slice(1));
      if (level < 1 || level > 6) {
        throw new Error(`Unsupported markdown-it heading level: ${token.tag}`);
      }
      return {
        block: {
          type: "heading",
          level: level as 1 | 2 | 3 | 4 | 5 | 6,
          content: normalizeInlineTokens(inline.children ?? []),
        },
        next: start + 3,
      };
    }
    case "paragraph_open": {
      const inline = tokens[start + 1];
      if (
        inline?.type !== "inline" ||
        tokens[start + 2]?.type !== "paragraph_close"
      ) {
        throw new Error("Malformed markdown-it paragraph");
      }
      return {
        block: {
          type: "paragraph",
          content: normalizeInlineTokens(inline.children ?? []),
        },
        next: start + 3,
      };
    }
    case "bullet_list_open":
      return parseList(tokens, start, false);
    case "ordered_list_open":
      return parseList(tokens, start, true);
    case "blockquote_open": {
      const quote = parseBlocksUntil(
        tokens,
        start + 1,
        new Set(["blockquote_close"]),
      );
      if (tokens[quote.next]?.type !== "blockquote_close") {
        throw new Error("Missing blockquote_close in markdown-it quote");
      }
      return {
        block: { type: "blockquote", blocks: quote.blocks },
        next: quote.next + 1,
      };
    }
    case "fence": {
      const info = token.info.trim();
      const language = info.length === 0 ? null : (info.split(/\s+/u)[0] ?? null);
      return {
        block: {
          type: "codeBlock",
          language: language === "" ? null : language,
          code: normalizeCode(token.content),
        },
        next: start + 1,
      };
    }
    case "code_block":
      return {
        block: {
          type: "codeBlock",
          language: null,
          code: normalizeCode(token.content),
        },
        next: start + 1,
      };
    case "hr":
      return { block: { type: "thematicBreak" }, next: start + 1 };
    case "table_open":
      return parseTable(tokens, start);
    default:
      throw new Error(`Unsupported markdown-it block token: ${token.type}`);
  }
}

function parseBlocksUntil(
  tokens: Token[],
  start: number,
  stops: ReadonlySet<string>,
): { blocks: MarkdownBlock[]; next: number } {
  const blocks: MarkdownBlock[] = [];
  let index = start;
  while (index < tokens.length) {
    if (stops.has(tokens[index]!.type)) break;
    const parsed = parseBlock(tokens, index);
    blocks.push(parsed.block);
    index = parsed.next;
  }
  return { blocks, next: index };
}

export function normalizeMarkdownTokens(tokens: Token[]): MarkdownBlock[] {
  const parsed = parseBlocksUntil(tokens, 0, new Set());
  if (parsed.next !== tokens.length) {
    throw new Error(
      `Unexpected trailing markdown-it token: ${tokens[parsed.next]?.type}`,
    );
  }
  return parsed.blocks;
}
