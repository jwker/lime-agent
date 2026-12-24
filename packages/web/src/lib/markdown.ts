import MarkdownIt, {
  type MarkdownItOptions,
  type Token,
} from "markdown-it";

export type WorkspaceMarkdownLinkResolution =
  | { kind: "external" | "anchor" | "other"; href?: string }
  | { kind: "workspace"; href: string; workspacePath: string };

export interface WorkspaceMarkdownContext {
  resolveImageSrc(src: string): string | null;
  resolveLink(href: string): WorkspaceMarkdownLinkResolution;
}

export interface WorkspaceMarkdownOutlineEntry {
  id: string;
  level: number;
  text: string;
}

interface WorkspaceMarkdownEnv {
  workspaceMarkdown?: WorkspaceMarkdownContext;
  headingSlugs?: Map<string, number>;
}

// Shared Markdown subset with iOS: raw HTML stays literal, soft breaks render
// as line breaks, and bare http/https URLs become links. Footnotes, task list
// checkboxes, math and syntax highlighting are outside the subset and stay
// readable text.
export const markdownOptions = {
  html: false,
  linkify: true,
  breaks: true,
} as const satisfies MarkdownItOptions;

const markdown = new MarkdownIt(markdownOptions);

const footnoteDefinitionPattern =
  /^((?: {0,3}(?:>|[-*+]|\d{1,9}[.)])[ \t]*)*(?: {0,3}))\[\^[^\]]+\]:/;

function codeLineIndexes(source: string): Set<number> {
  const lines = new Set<number>();
  for (const token of markdown.parse(source, {})) {
    if (token.type !== "fence" && token.type !== "code_block") continue;
    const start = token.map?.[0];
    const end = token.map?.[1];
    if (start === undefined || end === undefined) continue;
    for (let line = start; line < end; line += 1) {
      lines.add(line);
    }
  }
  return lines;
}

// markdown-it treats `[^1]: ...` as a link reference definition by default,
// which swallows footnote text. Escape definition lines outside code blocks so
// footnotes stay literal, readable paragraphs like the shared subset requires.
function escapeFootnoteDefinitions(source: string): string {
  const codeLines = codeLineIndexes(source);
  return source
    .split(/\r\n|\r|\n/)
    .map((line, index) => {
      if (codeLines.has(index)) return line;
      const definition = footnoteDefinitionPattern.exec(line);
      if (definition?.[1] !== undefined) {
        const prefix = definition[1];
        return `${prefix}\\[${line.slice(prefix.length + 1)}`;
      }
      return line;
    })
    .join("\n");
}

export function parseMarkdownTokens(text: string): Token[] {
  return markdown.parse(escapeFootnoteDefinitions(text), {});
}

function getWorkspaceMarkdownContext(
  env: unknown,
): WorkspaceMarkdownContext | undefined {
  return (env as WorkspaceMarkdownEnv | undefined)?.workspaceMarkdown;
}

function escapeHtml(value: string): string {
  return markdown.utils.escapeHtml(value);
}

function renderCodeBlock(code: string, info: string): string {
  const language = info.trim().split(/\s+/)[0] ?? "";
  const label = language.length > 0 ? language : "text";
  const escapedLabel = escapeHtml(label);
  const codeClass =
    language.length > 0 ? ` class="language-${escapedLabel}"` : "";
  return `<div class="md-code-block"><div class="md-code-header"><span class="md-code-lang">${escapedLabel}</span><button type="button" class="md-copy-btn" aria-label="复制代码" aria-live="polite">复制</button></div><pre><code${codeClass}>${escapeHtml(code)}</code></pre></div>\n`;
}

markdown.renderer.rules.fence = (tokens, index) => {
  const token = tokens[index];
  return renderCodeBlock(token?.content ?? "", token?.info ?? "");
};

markdown.renderer.rules.code_block = (tokens, index) => {
  const token = tokens[index];
  return renderCodeBlock(token?.content ?? "", "");
};

markdown.renderer.rules.table_open = (tokens, index, options, env, self) =>
  `<div class="md-table-scroll" role="region" aria-label="可横向滚动的表格" tabindex="0">${self.renderToken(tokens, index, options)}`;

markdown.renderer.rules.table_close = (tokens, index, options, env, self) =>
  `${self.renderToken(tokens, index, options)}</div>`;

function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function nextHeadingID(
  baseSlug: string,
  counts: Map<string, number>,
): string {
  const count = counts.get(baseSlug) ?? 0;
  counts.set(baseSlug, count + 1);
  return count === 0 ? baseSlug : `${baseSlug}-${count}`;
}

markdown.renderer.rules.heading_open = (
  tokens,
  index,
  options,
  env,
  self,
) => {
  const token = tokens[index];
  const context = getWorkspaceMarkdownContext(env);
  if (token !== undefined && context !== undefined) {
    const inline = tokens[index + 1];
    if (inline !== undefined && inline.type === "inline") {
      const headingText = self.renderInlineAsText(
        inline.children ?? [],
        options,
        env,
      );
      const baseSlug = slugifyHeading(headingText);
      if (baseSlug.length > 0) {
        const workspaceEnv = env as WorkspaceMarkdownEnv;
        const counts = workspaceEnv.headingSlugs ?? new Map<string, number>();
        workspaceEnv.headingSlugs = counts;
        token.attrSet("id", nextHeadingID(baseSlug, counts));
      }
    }
  }
  return self.renderToken(tokens, index, options);
};

export function extractWorkspaceMarkdownOutline(
  text: string,
): WorkspaceMarkdownOutlineEntry[] {
  const tokens = parseMarkdownTokens(text);
  const counts = new Map<string, number>();
  const entries: WorkspaceMarkdownOutlineEntry[] = [];
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token?.type !== "heading_open") continue;
    const inline = tokens[index + 1];
    if (inline?.type !== "inline") continue;
    const level = Number.parseInt(token.tag.slice(1), 10);
    if (!Number.isInteger(level)) continue;
    const headingText = markdown.renderer
      .renderInlineAsText(inline.children ?? [], markdown.options, {})
      .trim();
    const baseSlug = slugifyHeading(headingText);
    if (baseSlug.length === 0) continue;
    entries.push({
      id: nextHeadingID(baseSlug, counts),
      level,
      text: headingText,
    });
  }
  return entries;
}

const IMAGE_FALLBACK_TEXT = "图片无法加载";
export const IMAGE_FALLBACK_CLASS = "md-image-fallback";

export function resolveImageFallbackText(altText: string): string {
  return altText.trim().length > 0 ? altText : IMAGE_FALLBACK_TEXT;
}

function isAllowedRemoteImageSrc(src: string): boolean {
  try {
    const url = new URL(src);
    return (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname.length > 0
    );
  } catch {
    return false;
  }
}

function isRelativeImageSrc(src: string): boolean {
  return (
    src.length > 0 &&
    !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(src) &&
    !src.startsWith("/") &&
    !src.startsWith("#") &&
    !src.startsWith("?")
  );
}

function resolveImageSrc(
  src: string,
  context: WorkspaceMarkdownContext | undefined,
): string | null {
  if (isAllowedRemoteImageSrc(src)) return src;
  if (context !== undefined && isRelativeImageSrc(src)) {
    const resolved = context.resolveImageSrc(src);
    if (resolved !== null) return resolved;
  }
  return null;
}

function isInsideLink(tokens: Token[], index: number): boolean {
  let depth = 0;
  for (let cursor = 0; cursor < index; cursor += 1) {
    const type = tokens[cursor]?.type;
    if (type === "link_open") {
      depth += 1;
    } else if (type === "link_close") {
      depth = Math.max(0, depth - 1);
    }
  }
  return depth > 0;
}

function renderImageFallback(altText: string): string {
  return `<span class="${IMAGE_FALLBACK_CLASS}">${escapeHtml(resolveImageFallbackText(altText))}</span>`;
}

markdown.renderer.rules.image = (
  tokens,
  index,
  options,
  env,
  self,
) => {
  const token = tokens[index];
  if (token === undefined) return "";
  const altText = self.renderInlineAsText(token.children ?? [], options, env);
  const rawSrc = token.attrGet("src");
  const src = rawSrc === null ? "" : String(rawSrc);
  const resolvedSrc = resolveImageSrc(src, getWorkspaceMarkdownContext(env));
  if (resolvedSrc === null) {
    return renderImageFallback(altText);
  }

  const escapedSrc = escapeHtml(resolvedSrc);
  const rawTitle = token.attrGet("title");
  const titleAttr =
    rawTitle === null ? "" : ` title="${escapeHtml(String(rawTitle))}"`;
  const image = `<img src="${escapedSrc}" alt="${escapeHtml(altText)}"${titleAttr}>`;
  if (isInsideLink(tokens, index)) {
    return image;
  }
  return `<a class="md-image-link" href="${escapedSrc}" target="_blank" rel="noopener noreferrer">${image}</a>`;
};

markdown.renderer.rules.link_open = (tokens, index, options, env, self) => {
  const token = tokens[index];
  if (token !== undefined) {
    const context = getWorkspaceMarkdownContext(env);
    const rawHref = token.attrGet("href");
    const href = rawHref === null ? null : String(rawHref);
    const resolution =
      context !== undefined && href !== null
        ? context.resolveLink(href)
        : undefined;

    if (resolution === undefined) {
      token.attrSet("target", "_blank");
      token.attrSet("rel", "noopener noreferrer");
    } else if (resolution.kind === "external") {
      token.attrSet("target", "_blank");
      token.attrSet("rel", "noopener noreferrer");
    } else if (resolution.kind === "workspace") {
      token.attrSet("href", resolution.href);
      token.attrSet("data-workspace-link", resolution.workspacePath);
    } else if (resolution.kind === "anchor") {
      token.attrSet("href", resolution.href ?? href ?? "");
    } else if (resolution.href !== undefined) {
      token.attrSet("href", resolution.href);
    }
  }
  return self.renderToken(tokens, index, options);
};

export function renderChatMarkdown(text: string): string {
  return markdown.render(escapeFootnoteDefinitions(text));
}

export function renderWorkspaceMarkdown(
  text: string,
  context: WorkspaceMarkdownContext,
): string {
  return markdown.render(escapeFootnoteDefinitions(text), {
    workspaceMarkdown: context,
    headingSlugs: new Map<string, number>(),
  });
}
