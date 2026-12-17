import {
  mkdir,
  mkdtemp,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, afterEach, describe, expect, it, vi } from "vitest";
import { createAgent, workspaceDir, type CoreContext } from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "workspace-files-test-token";
const COOKIE_NAME = "lime_preview";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-workspace-files-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { root, ownerId: "local" };
}

function authHeaders(): Record<string, string> {
  return { Authorization: `Bearer ${TOKEN}` };
}

async function createDemoAgent(ctx: CoreContext, id = "demo"): Promise<string> {
  await createAgent(ctx, {
    id,
    name: "演示 Agent",
    description: "演示描述",
    model: "anthropic/claude-sonnet-5",
    prompt: "负责演示。",
  });
  const workspace = workspaceDir(ctx, id);
  await rm(join(workspace, ".pi"), { recursive: true, force: true });
  return workspace;
}

function extractTicket(response: Response): string {
  const setCookie = response.headers.get("set-cookie");
  expect(setCookie).not.toBeNull();
  const match = new RegExp(`^${COOKIE_NAME}=([^;]+)`).exec(setCookie ?? "");
  expect(match).not.toBeNull();
  return match![1];
}

async function issueTicket(
  app: ReturnType<typeof createApiApp>,
  id = "demo",
): Promise<{ ticket: string; expiresAt: string; setCookie: string }> {
  const response = await app.request(
    `/api/agents/${id}/workspace/preview-ticket`,
    { method: "POST", headers: authHeaders() },
  );
  expect(response.status).toBe(200);
  const body = (await response.json()) as { expiresAt: string };
  return {
    ticket: extractTicket(response),
    expiresAt: body.expiresAt,
    setCookie: response.headers.get("set-cookie") ?? "",
  };
}

function fileUrl(query: string, id = "demo"): string {
  return `/api/agents/${id}/workspace/file?path=${encodeURIComponent(query)}`;
}

function previewUrl(path: string, id = "demo"): string {
  return `/api/agents/${id}/workspace/preview/${path}`;
}

afterEach(() => {
  vi.useRealTimers();
});

describe("workspace 文件元数据接口", () => {
  it("图片文件返回元数据与受限预览地址", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    await writeFile(join(workspace, "logo.png"), "PNGDATA", "utf8");

    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request(fileUrl("logo.png"), {
      headers: authHeaders(),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      path: "logo.png",
      name: "logo.png",
      size: 7,
      previewType: "image",
      status: "ready",
      previewUrl: previewUrl("logo.png"),
    });
  });

  it("识别全部支持的图片扩展名并返回对应 MIME 与受限预览地址", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    const formats: Array<[string, string]> = [
      ["png", "image/png"],
      ["jpg", "image/jpeg"],
      ["jpeg", "image/jpeg"],
      ["gif", "image/gif"],
      ["webp", "image/webp"],
      ["svg", "image/svg+xml"],
      ["bmp", "image/bmp"],
    ];
    for (const [extension] of formats) {
      await writeFile(join(workspace, `image.${extension}`), "x", "utf8");
    }

    const app = createApiApp({ ctx, token: TOKEN });
    const { ticket } = await issueTicket(app);
    for (const [extension, mime] of formats) {
      const name = `image.${extension}`;
      const metadata = await app.request(fileUrl(name), {
        headers: authHeaders(),
      });
      expect(metadata.status, name).toBe(200);
      expect(await metadata.json(), name).toEqual({
        path: name,
        name,
        size: 1,
        previewType: "image",
        status: "ready",
        previewUrl: previewUrl(name),
      });

      const content = await app.request(previewUrl(name), {
        headers: { Cookie: `${COOKIE_NAME}=${ticket}` },
      });
      expect(content.status, name).toBe(200);
      expect(content.headers.get("content-type"), name).toBe(mime);
    }
  });

  it("嵌套路径的预览地址按路径段编码", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    await mkdir(join(workspace, "my images"), { recursive: true });
    await writeFile(join(workspace, "my images", "logo 1.png"), "x", "utf8");

    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request(fileUrl("my images/logo 1.png"), {
      headers: authHeaders(),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      path: "my images/logo 1.png",
      name: "logo 1.png",
      previewType: "image",
      previewUrl: previewUrl("my%20images/logo%201.png"),
    });
  });

  it("Markdown 文件返回元数据与文本内容", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    const content = "# 指南\n\n正文内容\n";
    await writeFile(join(workspace, "guide.md"), content, "utf8");
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request(fileUrl("guide.md"), {
      headers: authHeaders(),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      path: "guide.md",
      name: "guide.md",
      size: Buffer.byteLength(content, "utf8"),
      previewType: "markdown",
      status: "ready",
      content,
    });
  });

  it("不支持的类型只返回元数据与状态，不返回预览地址", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    await writeFile(join(workspace, "archive.zip"), "PK\u0003\u0004", "utf8");

    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request(fileUrl("archive.zip"), {
      headers: authHeaders(),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      path: "archive.zip",
      name: "archive.zip",
      size: 4,
      previewType: "unsupported",
      status: "unsupported",
    });
  });

  it("超过大小上限的文件返回文件过大且不返回预览地址", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    const textLimit = 2 * 1024 * 1024;
    const assetLimit = 10 * 1024 * 1024;
    await writeFile(join(workspace, "big.md"), Buffer.alloc(textLimit + 1, 97));
    await writeFile(join(workspace, "big.html"), Buffer.alloc(assetLimit + 1, 97));
    await writeFile(join(workspace, "exact.md"), Buffer.alloc(textLimit, 97));

    const app = createApiApp({ ctx, token: TOKEN });

    const markdown = await app.request(fileUrl("big.md"), {
      headers: authHeaders(),
    });
    expect(markdown.status).toBe(200);
    expect(await markdown.json()).toEqual({
      path: "big.md",
      name: "big.md",
      size: textLimit + 1,
      previewType: "markdown",
      status: "too_large",
      limitBytes: textLimit,
    });

    const html = await app.request(fileUrl("big.html"), {
      headers: authHeaders(),
    });
    expect(html.status).toBe(200);
    expect(await html.json()).toEqual({
      path: "big.html",
      name: "big.html",
      size: assetLimit + 1,
      previewType: "html",
      status: "too_large",
      limitBytes: assetLimit,
    });

    const exact = await app.request(fileUrl("exact.md"), {
      headers: authHeaders(),
    });
    expect(exact.status).toBe(200);
    expect(await exact.json()).toMatchObject({
      path: "exact.md",
      previewType: "markdown",
      status: "ready",
    });
  });

  it("目录、缺失文件、越界路径与排除路径返回对应错误", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    await mkdir(join(workspace, "docs"), { recursive: true });
    await mkdir(join(workspace, ".git"), { recursive: true });
    await writeFile(join(workspace, ".git", "config"), "secret", "utf8");
    const app = createApiApp({ ctx, token: TOKEN });

    const directory = await app.request(fileUrl("docs"), {
      headers: authHeaders(),
    });
    expect(directory.status).toBe(400);
    expect(await directory.json()).toMatchObject({
      error: { code: "WORKSPACE_NOT_FILE" },
    });

    const missing = await app.request(fileUrl("missing.png"), {
      headers: authHeaders(),
    });
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "WORKSPACE_FILE_NOT_FOUND" },
    });

    for (const query of ["../secret.txt", "/etc/passwd"]) {
      const response = await app.request(fileUrl(query), {
        headers: authHeaders(),
      });
      expect(response.status, query).toBe(403);
      expect(await response.json()).toMatchObject({
        error: { code: "WORKSPACE_PATH_FORBIDDEN" },
      });
    }

    const excluded = await app.request(fileUrl(".git/config"), {
      headers: authHeaders(),
    });
    expect(excluded.status).toBe(404);
    expect(await excluded.json()).toMatchObject({
      error: { code: "WORKSPACE_FILE_NOT_FOUND" },
    });
  });

  it("越界符号链接被拒绝，workspace 内符号链接正常返回元数据", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    const outside = await mkdtemp(join(tmpdir(), "lime-api-outside-"));
    onTestFinished(async () => {
      await rm(outside, { recursive: true, force: true });
    });
    await writeFile(join(outside, "secret.png"), "secret", "utf8");
    await writeFile(join(workspace, "logo.png"), "PNGDATA", "utf8");
    await symlink(join(outside, "secret.png"), join(workspace, "escape.png"));
    await symlink(join(workspace, "logo.png"), join(workspace, "cover"));

    const app = createApiApp({ ctx, token: TOKEN });

    const escaped = await app.request(fileUrl("escape.png"), {
      headers: authHeaders(),
    });
    expect(escaped.status).toBe(403);
    expect(await escaped.json()).toMatchObject({
      error: { code: "WORKSPACE_PATH_FORBIDDEN" },
    });

    const inside = await app.request(fileUrl("cover"), {
      headers: authHeaders(),
    });
    expect(inside.status).toBe(200);
    expect(await inside.json()).toEqual({
      path: "cover",
      name: "cover",
      size: 7,
      previewType: "image",
      status: "ready",
      previewUrl: previewUrl("cover"),
    });
  });

  it("需要 Bearer 令牌", async () => {
    const ctx = await tempContext();
    await createDemoAgent(ctx);
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request(fileUrl("logo.png"));
    expect(response.status).toBe(401);
  });
});

describe("预览票据签发接口", () => {
  it("需要 Bearer 认证且 Agent 必须存在", async () => {
    const ctx = await tempContext();
    await createDemoAgent(ctx);
    const app = createApiApp({ ctx, token: TOKEN });

    const unauthorized = await app.request(
      "/api/agents/demo/workspace/preview-ticket",
      { method: "POST" },
    );
    expect(unauthorized.status).toBe(401);

    const missing = await app.request(
      "/api/agents/missing/workspace/preview-ticket",
      { method: "POST", headers: authHeaders() },
    );
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });
  });

  it("下发 HttpOnly、SameSite=Strict、限定 Agent 预览路径且 30 分钟有效的 cookie", async () => {
    const ctx = await tempContext();
    await createDemoAgent(ctx);
    const app = createApiApp({ ctx, token: TOKEN });
    const before = Date.now();

    const { expiresAt, setCookie } = await issueTicket(app);

    expect(setCookie).toContain(`${COOKIE_NAME}=`);
    expect(setCookie).toContain("Path=/api/agents/demo/workspace/preview/");
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Max-Age=1800");
    expect(Math.abs(Date.parse(expiresAt) - (before + 30 * 60 * 1000))).toBeLessThan(
      5000,
    );
  });
});

describe("受限预览接口", () => {
  it("缺少票据、仅有 Bearer 令牌或票据过期时返回 401", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    await writeFile(join(workspace, "logo.png"), "PNGDATA", "utf8");
    const app = createApiApp({ ctx, token: TOKEN });

    const missing = await app.request(previewUrl("logo.png"));
    expect(missing.status).toBe(401);
    expect(await missing.json()).toMatchObject({
      error: { code: "PREVIEW_TICKET_INVALID" },
    });

    const bearerOnly = await app.request(previewUrl("logo.png"), {
      headers: authHeaders(),
    });
    expect(bearerOnly.status).toBe(401);

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T00:00:00.000Z"));
    const { ticket } = await issueTicket(app);
    vi.setSystemTime(new Date("2026-12-17T00:30:00.001Z"));
    const expired = await app.request(previewUrl("logo.png"), {
      headers: { Cookie: `${COOKIE_NAME}=${ticket}` },
    });
    expect(expired.status).toBe(401);
    expect(await expired.json()).toMatchObject({
      error: { code: "PREVIEW_TICKET_INVALID" },
    });
  });

  it("HTML 预览返回文档内容与受限 CSP，票据过期后重新签发可继续加载", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    const html =
      '<!doctype html><script>window.ran = true</script><p>HTML 内容</p>';
    await mkdir(join(workspace, "site"), { recursive: true });
    await writeFile(join(workspace, "site", "index.html"), html, "utf8");
    const app = createApiApp({ ctx, token: TOKEN });

    const metadata = await app.request(fileUrl("site/index.html"), {
      headers: authHeaders(),
    });
    expect(metadata.status).toBe(200);
    expect(await metadata.json()).toEqual({
      path: "site/index.html",
      name: "index.html",
      size: Buffer.byteLength(html, "utf8"),
      previewType: "html",
      status: "ready",
      previewUrl: previewUrl("site/index.html"),
    });

    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T00:00:00.000Z"));
    const first = await issueTicket(app);

    const firstPreview = await app.request(previewUrl("site/index.html"), {
      headers: { Cookie: `${COOKIE_NAME}=${first.ticket}` },
    });
    expect(firstPreview.status).toBe(200);
    expect(firstPreview.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(firstPreview.headers.get("content-security-policy")).toBe(
      "sandbox allow-scripts allow-forms allow-modals allow-popups",
    );
    expect(await firstPreview.text()).toBe(html);

    vi.setSystemTime(new Date("2026-12-17T00:30:00.001Z"));
    const expired = await app.request(previewUrl("site/index.html"), {
      headers: { Cookie: `${COOKIE_NAME}=${first.ticket}` },
    });
    expect(expired.status).toBe(401);

    const second = await issueTicket(app);
    expect(second.ticket).not.toBe(first.ticket);
    const refreshed = await app.request(previewUrl("site/index.html"), {
      headers: { Cookie: `${COOKIE_NAME}=${second.ticket}` },
    });
    expect(refreshed.status).toBe(200);
    expect(await refreshed.text()).toBe(html);
  });

  it("按正确 MIME 返回图片与 HTML 相对资源，并附加 sandbox CSP 且不设置 X-Frame-Options", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    await mkdir(join(workspace, "site"), { recursive: true });
    await writeFile(join(workspace, "logo.png"), pngBytes);
    await writeFile(
      join(workspace, "site", "index.html"),
      '<!doctype html><link rel="stylesheet" href="style.css"><script src="app.js"></script><img src="pic.png">',
      "utf8",
    );
    await writeFile(join(workspace, "site", "style.css"), "body{}", "utf8");
    await writeFile(join(workspace, "site", "app.js"), "console.log(1)", "utf8");
    await writeFile(join(workspace, "site", "pic.png"), pngBytes);
    await writeFile(
      join(workspace, "site", "icon.svg"),
      '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
      "utf8",
    );

    const app = createApiApp({ ctx, token: TOKEN });
    const { ticket } = await issueTicket(app);
    const cookieHeaders = { Cookie: `${COOKIE_NAME}=${ticket}` };

    const image = await app.request(previewUrl("logo.png"), {
      headers: cookieHeaders,
    });
    expect(image.status).toBe(200);
    expect(image.headers.get("content-type")).toBe("image/png");
    expect(Buffer.from(await image.arrayBuffer())).toEqual(pngBytes);
    const csp = image.headers.get("content-security-policy") ?? "";
    expect(csp).toContain("sandbox");
    expect(csp).toContain("allow-scripts");
    expect(csp).toContain("allow-forms");
    expect(csp).toContain("allow-modals");
    expect(csp).toContain("allow-popups");
    expect(csp).not.toContain("allow-same-origin");
    expect(image.headers.get("x-frame-options")).toBeNull();

    const cases: Array<[string, string]> = [
      ["site/index.html", "text/html"],
      ["site/style.css", "text/css"],
      ["site/app.js", "text/javascript"],
      ["site/pic.png", "image/png"],
      ["site/icon.svg", "image/svg+xml"],
    ];
    for (const [path, expectedType] of cases) {
      const response = await app.request(previewUrl(path), {
        headers: cookieHeaders,
      });
      expect(response.status, path).toBe(200);
      expect(response.headers.get("content-type"), path).toContain(expectedType);
      expect(response.headers.get("content-security-policy"), path).toContain(
        "sandbox",
      );
    }
    const svg = await app.request(previewUrl("site/icon.svg"), {
      headers: cookieHeaders,
    });
    const svgCsp = svg.headers.get("content-security-policy") ?? "";
    expect(svgCsp).toContain("sandbox");
    expect(svgCsp).not.toContain("allow-scripts");
    expect(svgCsp).not.toContain("allow-same-origin");
  });

  it("不同 Agent 的预览票据不能互相访问", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    const otherWorkspace = await createDemoAgent(ctx, "other");
    await writeFile(join(workspace, "logo.png"), "PNGDATA", "utf8");
    await writeFile(join(otherWorkspace, "logo.png"), "OTHERC", "utf8");
    const app = createApiApp({ ctx, token: TOKEN });

    const { ticket } = await issueTicket(app, "demo");
    const response = await app.request(previewUrl("logo.png", "other"), {
      headers: { Cookie: `${COOKIE_NAME}=${ticket}` },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "PREVIEW_TICKET_FORBIDDEN" },
    });
  });

  it("拒绝越界、绝对路径、排除路径和越界符号链接，超过大小上限时不读取内容", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    const outside = await mkdtemp(join(tmpdir(), "lime-api-outside-"));
    onTestFinished(async () => {
      await rm(outside, { recursive: true, force: true });
    });
    await writeFile(join(outside, "secret.png"), "secret", "utf8");
    await mkdir(join(workspace, ".git"), { recursive: true });
    await writeFile(join(workspace, ".git", "config"), "secret", "utf8");
    await symlink(join(outside, "secret.png"), join(workspace, "escape.png"));
    await writeFile(
      join(workspace, "big.html"),
      Buffer.alloc(10 * 1024 * 1024 + 1, 97),
    );
    await writeFile(join(workspace, "big.md"), Buffer.alloc(2 * 1024 * 1024 + 1, 97));
    await writeFile(join(workspace, "archive.zip"), "PK", "utf8");
    const app = createApiApp({ ctx, token: TOKEN });
    const { ticket } = await issueTicket(app);
    const cookieHeaders = { Cookie: `${COOKIE_NAME}=${ticket}` };

    for (const path of ["%2e%2e%2fsecret.png", "%2Fetc%2Fpasswd"]) {
      const response = await app.request(
        `/api/agents/demo/workspace/preview/${path}`,
        { headers: cookieHeaders },
      );
      expect(response.status, path).toBe(403);
      expect(await response.json()).toMatchObject({
        error: { code: "WORKSPACE_PATH_FORBIDDEN" },
      });
    }

    const excluded = await app.request(previewUrl(".git/config"), {
      headers: cookieHeaders,
    });
    expect(excluded.status).toBe(404);
    expect(await excluded.json()).toMatchObject({
      error: { code: "WORKSPACE_FILE_NOT_FOUND" },
    });

    const escaped = await app.request(previewUrl("escape.png"), {
      headers: cookieHeaders,
    });
    expect(escaped.status).toBe(403);
    expect(await escaped.json()).toMatchObject({
      error: { code: "WORKSPACE_PATH_FORBIDDEN" },
    });

    const tooLarge = await app.request(previewUrl("big.html"), {
      headers: cookieHeaders,
    });
    expect(tooLarge.status).toBe(413);
    expect(await tooLarge.json()).toMatchObject({
      error: { code: "WORKSPACE_FILE_TOO_LARGE" },
    });

    const markdownTooLarge = await app.request(previewUrl("big.md"), {
      headers: cookieHeaders,
    });
    expect(markdownTooLarge.status).toBe(413);
    expect(await markdownTooLarge.json()).toMatchObject({
      error: { code: "WORKSPACE_FILE_TOO_LARGE" },
    });

    const unsupported = await app.request(previewUrl("archive.zip"), {
      headers: cookieHeaders,
    });
    expect(unsupported.status).toBe(400);
    expect(await unsupported.json()).toMatchObject({
      error: { code: "WORKSPACE_PREVIEW_UNSUPPORTED" },
    });
  });
});
