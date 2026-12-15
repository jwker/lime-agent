import { createHash } from "node:crypto";
import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createAgent } from "../src/core/create.js";
import { sessionsDir, workspaceDir } from "../src/core/paths.js";
import { resolveRunContext } from "../src/core/run-context.js";
import { createTempRoot, pathExists } from "./helpers.js";

async function createDemo(ctx: Parameters<typeof createAgent>[0]) {
  await createAgent(ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "hello",
  });
}

function scopeDir(root: string, cwd: string): string {
  const key = createHash("sha256").update(cwd).digest("hex").slice(0, 16);
  return join(root, "agents", "demo", "sessions", "scopes", key);
}

describe("resolveRunContext", () => {
  it("默认使用规范化后的 workspace 目录", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));

    const runContext = await resolveRunContext(temp.ctx, "demo");

    expect(runContext).toEqual({
      workingDirectory: workspace,
      projectTrust: "ignore",
      isWorkspace: true,
      sessionDir: sessionsDir(temp.ctx, "demo"),
    });
  });

  it("项目目录默认不信任，显式 approve 时信任", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const project = join(temp.root, "project");
    await mkdir(project);
    const canonical = await realpath(project);

    const ignored = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: project,
    });
    expect(ignored).toEqual({
      workingDirectory: canonical,
      projectTrust: "ignore",
      isWorkspace: false,
      sessionDir: scopeDir(temp.root, canonical),
    });

    const approved = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: canonical,
      projectTrust: "approve",
    });
    expect(approved.projectTrust).toBe("approve");
    expect(approved.workingDirectory).toBe(canonical);
    expect(approved.sessionDir).toBe(scopeDir(temp.root, canonical));
  });

  it("工作目录是 workspace 时把 approve 归一为 ignore", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));

    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: workspace,
      projectTrust: "approve",
    });

    expect(runContext.isWorkspace).toBe(true);
    expect(runContext.projectTrust).toBe("ignore");
  });

  it("workspace 的符号链接解析后仍识别为 workspace", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
    const linkedWorkspace = join(temp.root, "workspace-link");
    await symlink(workspace, linkedWorkspace, "dir");

    const runContext = await resolveRunContext(temp.ctx, "demo", {
      workingDirectory: linkedWorkspace,
      projectTrust: "approve",
    });

    expect(runContext.workingDirectory).toBe(workspace);
    expect(runContext.isWorkspace).toBe(true);
    expect(runContext.projectTrust).toBe("ignore");
  });

  it("解析运行上下文时不创建目录", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const project = join(temp.root, "project");
    await mkdir(project);
    const canonical = await realpath(project);

    await resolveRunContext(temp.ctx, "demo", { workingDirectory: project });

    expect(await pathExists(scopeDir(temp.root, canonical))).toBe(false);
  });

  it("拒绝相对路径、不存在的路径和文件", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const file = join(temp.root, "file.txt");
    await writeFile(file, "x", "utf8");

    await expect(
      resolveRunContext(temp.ctx, "demo", { workingDirectory: "project" }),
    ).rejects.toMatchObject({ code: "INVALID_WORKING_DIR" });

    await expect(
      resolveRunContext(temp.ctx, "demo", { workingDirectory: "" }),
    ).rejects.toMatchObject({ code: "INVALID_WORKING_DIR" });

    await expect(
      resolveRunContext(temp.ctx, "demo", {
        workingDirectory: join(temp.root, "missing"),
      }),
    ).rejects.toMatchObject({ code: "INVALID_WORKING_DIR" });

    await expect(
      resolveRunContext(temp.ctx, "demo", { workingDirectory: file }),
    ).rejects.toMatchObject({ code: "INVALID_WORKING_DIR" });
  });
});
