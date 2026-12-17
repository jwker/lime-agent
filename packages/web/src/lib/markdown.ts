import MarkdownIt from "markdown-it";

export type WorkspaceMarkdownLinkResolution =
  | { kind: "external" | "anchor" | "other"; href?: string }
  | { kind: "workspace"; href: string; workspacePath: string };

export interface WorkspaceMarkdownContext {
  resolveImageSrc(src: string): string | null;
  resolveLink(href: string): WorkspaceMarkdownLinkResolution;
}

interface WorkspaceMarkdownEnv {
  workspaceMarkdown?: WorkspaceMarkdownContext;
  headingSlugs?: Map<string, number>;
}

const markdown = new MarkdownIt({
  html: false,
  linkify: true,
  breaks: true,
});

function getWorkspaceMarkdownContext(
  env: unknown,
): WorkspaceMarkdownContext | undefined {
  return (env as WorkspaceMarkdownEnv | undefined)?.workspaceMarkdown;
}

function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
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
        const count = counts.get(baseSlug) ?? 0;
        counts.set(baseSlug, count + 1);
        token.attrSet("id", count === 0 ? baseSlug : `${baseSlug}-${count}`);
      }
    }
  }
  return self.renderToken(tokens, index, options);
};

const defaultImageRule = markdown.renderer.rules.image;

markdown.renderer.rules.image = (
  tokens,
  index,
  options,
  env,
  self,
) => {
  const token = tokens[index];
  const context = getWorkspaceMarkdownContext(env);
  if (token !== undefined && context !== undefined) {
    const src = token.attrGet("src");
    if (src !== null) {
      const resolved = context.resolveImageSrc(String(src));
      if (resolved !== null) token.attrSet("src", resolved);
    }
  }
  if (defaultImageRule !== undefined) {
    return defaultImageRule(tokens, index, options, env, self);
  }
  return self.renderToken(tokens, index, options);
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
  return markdown.render(text);
}

export function renderWorkspaceMarkdown(
  text: string,
  context: WorkspaceMarkdownContext,
): string {
  return markdown.render(text, {
    workspaceMarkdown: context,
    headingSlugs: new Map<string, number>(),
  });
}
