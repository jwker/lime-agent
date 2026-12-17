import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished, describe, expect, it } from "vitest";
import { createAgent, workspaceDir, type CoreContext } from "@lime/core";
import { createApiApp } from "../src/app.js";

const TOKEN = "workspace-tree-test-token";

async function tempContext(): Promise<CoreContext> {
  const root = await mkdtemp(join(tmpdir(), "lime-api-workspace-"));
  onTestFinished(async () => {
    await rm(root, { recursive: true, force: true });
  });
  return { root, ownerId: "local" };
}

function headers(): Record<string, string> {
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
  // createAgent 生成的运行时资源目录不属于夹具内容，清理后目录项可预期。
  await rm(join(workspace, ".pi"), { recursive: true, force: true });
  return workspace;
}

async function treeRequest(
  app: ReturnType<typeof createApiApp>,
  query?: string,
  id = "demo",
) {
  const suffix = query === undefined ? "" : `?path=${query}`;
  return await app.request(`/api/agents/${id}/workspace/tree${suffix}`, {
    headers: headers(),
  });
}

describe("workspace 目录树接口", () => {
  it("按目录懒加载，目录在前、文件在后并自然排序，排除默认项但展示其他点文件", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    await mkdir(join(workspace, "alpha"), { recursive: true });
    await mkdir(join(workspace, "z-dir"), { recursive: true });
    await mkdir(join(workspace, ".hidden-dir"), { recursive: true });
    await mkdir(join(workspace, ".git"), { recursive: true });
    await mkdir(join(workspace, "node_modules", "pkg"), { recursive: true });
    await writeFile(join(workspace, "alpha", "guide.md"), "# 指南\n", "utf8");
    await writeFile(join(workspace, "file10.txt"), "10", "utf8");
    await writeFile(join(workspace, "file2.txt"), "2", "utf8");
    await writeFile(join(workspace, "file1.txt"), "1", "utf8");
    await writeFile(join(workspace, ".env"), "A=1", "utf8");
    await writeFile(join(workspace, ".DS_Store"), "junk", "utf8");
    await writeFile(join(workspace, "index.html"), "<h1>hi</h1>", "utf8");
    await writeFile(join(workspace, "logo.png"), "png", "utf8");

    const app = createApiApp({ ctx, token: TOKEN });
    const response = await treeRequest(app);

    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      path: string;
      entries: Array<Record<string, unknown>>;
    };
    expect(body.path).toBe("");
    expect(body.entries).toEqual([
      { name: ".hidden-dir", path: ".hidden-dir", type: "directory" },
      { name: "alpha", path: "alpha", type: "directory" },
      { name: "z-dir", path: "z-dir", type: "directory" },
      { name: ".env", path: ".env", type: "file", size: 3, previewType: "unsupported" },
      {
        name: "file1.txt",
        path: "file1.txt",
        type: "file",
        size: 1,
        previewType: "unsupported",
      },
      {
        name: "file2.txt",
        path: "file2.txt",
        type: "file",
        size: 1,
        previewType: "unsupported",
      },
      {
        name: "file10.txt",
        path: "file10.txt",
        type: "file",
        size: 2,
        previewType: "unsupported",
      },
      {
        name: "index.html",
        path: "index.html",
        type: "file",
        size: 11,
        previewType: "html",
      },
      { name: "logo.png", path: "logo.png", type: "file", size: 3, previewType: "image" },
    ]);

    const children = await treeRequest(app, "alpha");
    expect(children.status).toBe(200);
    expect(await children.json()).toEqual({
      path: "alpha",
      entries: [
        {
          name: "guide.md",
          path: "alpha/guide.md",
          type: "file",
          size: 9,
          previewType: "markdown",
        },
      ],
    });

    for (const excluded of [".git", "node_modules"]) {
      const response = await treeRequest(app, excluded);
      expect(response.status, excluded).toBe(404);
      expect(await response.json()).toMatchObject({
        error: { code: "WORKSPACE_DIR_NOT_FOUND" },
      });
    }
  });

  it("规范化包含重复分隔符和 . 的目录路径", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    await mkdir(join(workspace, "alpha"), { recursive: true });
    await writeFile(join(workspace, "alpha", "a.md"), "a", "utf8");

    const app = createApiApp({ ctx, token: TOKEN });
    const response = await treeRequest(app, "alpha/%2E//");

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      path: "alpha",
      entries: [
        {
          name: "a.md",
          path: "alpha/a.md",
          type: "file",
          size: 1,
          previewType: "markdown",
        },
      ],
    });
  });

  it("空 workspace 返回空目录项", async () => {
    const ctx = await tempContext();
    await createDemoAgent(ctx);
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await treeRequest(app);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ path: "", entries: [] });
  });

  it("拒绝 ..、绝对路径和越界路径", async () => {
    const ctx = await tempContext();
    await createDemoAgent(ctx);
    const app = createApiApp({ ctx, token: TOKEN });

    for (const query of [
      "..",
      "../",
      "alpha/../../etc",
      "%2e%2e",
      "%2Fetc",
      "/etc/passwd",
      "..%5Cwindows",
    ]) {
      const response = await treeRequest(app, query);
      expect(response.status, query).toBe(403);
      expect(await response.json()).toMatchObject({
        error: { code: "WORKSPACE_PATH_FORBIDDEN" },
      });
    }
  });

  it("不跟随指向 workspace 之外的符号链接，workspace 内的符号链接正常展示", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    const outside = await mkdtemp(join(tmpdir(), "lime-api-outside-"));
    onTestFinished(async () => {
      await rm(outside, { recursive: true, force: true });
    });
    await writeFile(join(outside, "secret.txt"), "secret", "utf8");
    await mkdir(join(outside, "secret-dir"), { recursive: true });

    await mkdir(join(workspace, "real-dir"), { recursive: true });
    await writeFile(join(workspace, "real.md"), "# real", "utf8");
    await writeFile(join(workspace, "logo.png"), "png", "utf8");
    await writeFile(join(workspace, "real-dir", "inner.txt"), "inner", "utf8");
    await symlink(join(workspace, "real.md"), join(workspace, "link.md"));
    await symlink(join(workspace, "logo.png"), join(workspace, "cover"));
    await symlink(join(workspace, "real-dir"), join(workspace, "link-dir"));
    await symlink(join(outside, "secret.txt"), join(workspace, "escape.txt"));
    await symlink(join(outside, "secret-dir"), join(workspace, "escape-dir"));
    await symlink(join(workspace, "missing.txt"), join(workspace, "broken.txt"));

    const app = createApiApp({ ctx, token: TOKEN });
    const response = await treeRequest(app);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      entries: Array<{ name: string; type: string; previewType?: string }>;
    };
    expect(body.entries.map((entry) => entry.name)).toEqual([
      "link-dir",
      "real-dir",
      "cover",
      "link.md",
      "logo.png",
      "real.md",
    ]);
    expect(body.entries.find((entry) => entry.name === "link-dir")?.type).toBe(
      "directory",
    );
    expect(body.entries.find((entry) => entry.name === "link.md")).toMatchObject({
      type: "file",
      previewType: "markdown",
    });
    expect(body.entries.find((entry) => entry.name === "cover")).toMatchObject({
      type: "file",
      previewType: "image",
    });

    const viaLink = await treeRequest(app, "link-dir");
    expect(viaLink.status).toBe(200);
    expect(await viaLink.json()).toMatchObject({
      path: "link-dir",
      entries: [
        {
          name: "inner.txt",
          path: "link-dir/inner.txt",
          type: "file",
        },
      ],
    });

    const escaped = await treeRequest(app, "escape-dir");
    expect(escaped.status).toBe(403);
    expect(await escaped.json()).toMatchObject({
      error: { code: "WORKSPACE_PATH_FORBIDDEN" },
    });
  });

  it("workspace 根目录是指向外部目录的符号链接时拒绝访问", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    const outside = await mkdtemp(join(tmpdir(), "lime-api-outside-"));
    onTestFinished(async () => {
      await rm(outside, { recursive: true, force: true });
    });
    await writeFile(join(outside, "secret.txt"), "secret", "utf8");
    await rm(workspace, { recursive: true, force: true });
    await symlink(outside, workspace, "dir");

    const app = createApiApp({ ctx, token: TOKEN });
    const response = await treeRequest(app);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      error: { code: "WORKSPACE_PATH_FORBIDDEN" },
    });
  });

  it("目录不存在或路径不是目录时返回对应错误", async () => {
    const ctx = await tempContext();
    const workspace = await createDemoAgent(ctx);
    await writeFile(join(workspace, "note.md"), "note", "utf8");
    const app = createApiApp({ ctx, token: TOKEN });

    const missing = await treeRequest(app, "missing");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "WORKSPACE_DIR_NOT_FOUND" },
    });

    const file = await treeRequest(app, "note.md");
    expect(file.status).toBe(400);
    expect(await file.json()).toMatchObject({
      error: { code: "WORKSPACE_NOT_DIRECTORY" },
    });
  });

  it("Agent 不存在或配置损坏时返回对应错误且不泄露绝对路径", async () => {
    const ctx = await tempContext();
    const app = createApiApp({ ctx, token: TOKEN });

    const missing = await treeRequest(app, undefined, "missing");
    expect(missing.status).toBe(404);
    expect(await missing.json()).toMatchObject({
      error: { code: "AGENT_NOT_FOUND" },
    });

    await mkdir(join(ctx.root, "agents", "broken", "workspace"), {
      recursive: true,
    });
    await writeFile(
      join(ctx.root, "agents", "broken", "agent.json"),
      "{ invalid json",
      "utf8",
    );
    const broken = await treeRequest(app, undefined, "broken");
    expect(broken.status).toBe(400);
    const text = await broken.text();
    expect(text).toContain("INVALID_AGENT_JSON");
    expect(text).not.toContain(ctx.root);
  });

  it("需要 Bearer 令牌", async () => {
    const ctx = await tempContext();
    await createDemoAgent(ctx);
    const app = createApiApp({ ctx, token: TOKEN });

    const response = await app.request("/api/agents/demo/workspace/tree");
    expect(response.status).toBe(401);
  });
});
