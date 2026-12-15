import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vitest";
import { describe, expect, it } from "vitest";
import { createApiApp } from "../src/app.js";

const TOKEN = "test-token";
const ctx = { root: "/tmp/lime-api-test", ownerId: "local" };

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  onTestFinished(async () => {
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}

function auth(token = TOKEN): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

describe("createApiApp 认证与基础接口", () => {
  it("健康检查不要求令牌", async () => {
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/health");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("缺少令牌、格式错误或令牌错误时返回 401", async () => {
    const app = createApiApp({ ctx, token: TOKEN });

    const cases: Array<Record<string, string>> = [
      {},
      { Authorization: "Token test-token" },
      { Authorization: "Bearer" },
      { Authorization: "Bearer wrong-token" },
    ];
    for (const headers of cases) {
      const response = await app.request("/api/auth/verify", { headers });

      expect(response.status).toBe(401);
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
      expect(await response.json()).toEqual({
        error: {
          code: "UNAUTHORIZED",
          message: "访问令牌无效或缺失。",
        },
      });
    }
  });

  it("携带正确令牌可以通过验证", async () => {
    const app = createApiApp({ ctx, token: TOKEN });
    const response = await app.request("/api/auth/verify", {
      headers: auth(),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("允许包含内部空格的令牌通过验证", async () => {
    const app = createApiApp({ ctx, token: "my token" });
    const response = await app.request("/api/auth/verify", {
      headers: { Authorization: "Bearer my token" },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("未知 /api 路径在认证后返回 JSON 404", async () => {
    const app = createApiApp({ ctx, token: TOKEN });

    const unauthorized = await app.request("/api/missing");
    expect(unauthorized.status).toBe(401);

    const response = await app.request("/api/missing", { headers: auth() });
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      error: { code: "NOT_FOUND" },
    });
  });

  it("响应包含安全响应头且不启用 CORS", async () => {
    const app = createApiApp({ ctx, token: TOKEN });

    for (const response of [
      await app.request("/api/health"),
      await app.request("/api/auth/verify", { headers: auth() }),
      await app.request("/api/auth/verify"),
    ]) {
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(response.headers.get("referrer-policy")).toBe("no-referrer");
      expect(response.headers.get("x-frame-options")).toBe("DENY");
      expect(response.headers.get("access-control-allow-origin")).toBeNull();
    }
  });
});

describe("createApiApp 静态资源", () => {
  it("托管前端构建产物并支持 SPA 路由回退", async () => {
    const webDist = await tempDir("lime-web-dist-");
    await mkdir(join(webDist, "assets"));
    await writeFile(
      join(webDist, "index.html"),
      "<!doctype html><html><body>lime app</body></html>",
      "utf8",
    );
    await writeFile(
      join(webDist, "assets", "app.js"),
      "console.log('lime');",
      "utf8",
    );

    const app = createApiApp({ ctx, token: TOKEN, webDist });

    const root = await app.request("/");
    expect(root.status).toBe(200);
    expect(await root.text()).toContain("lime app");
    expect(root.headers.get("content-type")).toContain("text/html");

    const asset = await app.request("/assets/app.js");
    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe("console.log('lime');");
    expect(asset.headers.get("content-type")).toContain("javascript");

    const fallback = await app.request("/agents/demo");
    expect(fallback.status).toBe(200);
    expect(await fallback.text()).toContain("lime app");

    const apiMissing = await app.request("/api/missing", {
      headers: auth(),
    });
    expect(apiMissing.status).toBe(404);
    expect(await apiMissing.json()).toMatchObject({
      error: { code: "NOT_FOUND" },
    });

    const staleAsset = await app.request("/assets/index-old.js");
    expect(staleAsset.status).toBe(404);
    expect(await staleAsset.text()).not.toContain("lime app");

    const favicon = await app.request("/favicon.ico");
    expect(favicon.status).toBe(404);

    const badPath = await app.request("/foo%00");
    expect(badPath.status).toBe(400);
  });

  it("构建产物缺失时页面返回 503 提示且接口仍可用", async () => {
    const missing = join(await tempDir("lime-missing-web-"), "dist");
    const app = createApiApp({ ctx, token: TOKEN, webDist: missing });

    const page = await app.request("/");
    expect(page.status).toBe(503);
    expect(await page.text()).toContain("pnpm build");

    const route = await app.request("/agents/demo");
    expect(route.status).toBe(503);
    expect(await route.text()).toContain("pnpm build");

    const health = await app.request("/api/health");
    expect(health.status).toBe(200);

    const verify = await app.request("/api/auth/verify", {
      headers: auth(),
    });
    expect(verify.status).toBe(200);
  });

  it("目录存在但没有 index.html 时也按构建产物缺失处理", async () => {
    const webDist = await tempDir("lime-empty-web-");
    const app = createApiApp({ ctx, token: TOKEN, webDist });

    const page = await app.request("/");
    expect(page.status).toBe(503);
    expect(await page.text()).toContain("pnpm build");
  });
});
