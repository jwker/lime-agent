import { mkdir, stat, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LimeError } from "../src/errors.js";
import {
  agentDir,
  agentsDir,
  assertSafePathSegment,
  cleanupStaleAgentTemps,
  ensureAgentDirsAt,
  ensureDirs,
  ensureRoot,
  extensionsDir,
  isInside,
  libraryDir,
  logsDir,
  memoryDir,
  sessionsDir,
  sharedDir,
  skillsDir,
  trashDir,
  workspaceDir,
} from "../src/paths.js";
import { createTempRoot, pathExists } from "./helpers.js";

describe("路径推导", () => {
  const ctx = { root: "/tmp/lime-root", ownerId: "local" };

  it("按根目录推导约定路径", () => {
    expect(agentsDir(ctx)).toBe(join("/tmp/lime-root", "agents"));
    expect(trashDir(ctx)).toBe(join("/tmp/lime-root", ".trash"));
    expect(sharedDir(ctx)).toBe(join("/tmp/lime-root", "shared"));
    expect(agentDir(ctx, "demo")).toBe(join("/tmp/lime-root", "agents", "demo"));
    expect(workspaceDir(ctx, "demo")).toBe(
      join("/tmp/lime-root", "agents", "demo", "workspace"),
    );
    expect(sessionsDir(ctx, "demo")).toBe(
      join("/tmp/lime-root", "agents", "demo", "sessions"),
    );
    expect(logsDir(ctx, "demo")).toBe(
      join("/tmp/lime-root", "agents", "demo", "logs"),
    );
    expect(extensionsDir(ctx, "demo")).toBe(
      join("/tmp/lime-root", "agents", "demo", "extensions"),
    );
    expect(skillsDir(ctx, "demo")).toBe(
      join("/tmp/lime-root", "agents", "demo", "skills"),
    );
    expect(libraryDir(ctx, "demo")).toBe(
      join("/tmp/lime-root", "agents", "demo", "library"),
    );
    expect(memoryDir(ctx, "demo")).toBe(
      join("/tmp/lime-root", "agents", "demo", "memory"),
    );
  });
});

describe("assertSafePathSegment", () => {
  it.each(["a", "a1", "my-agent", "a-b-c"])("接受安全目录名 %s", (id) => {
    expect(() => assertSafePathSegment(id)).not.toThrow();
  });

  it.each(["", ".", "..", "a/b", "a\\b", "a\0b"])(
    "拒绝不安全目录名 %j",
    (id) => {
      expect(() => assertSafePathSegment(id)).toThrow(LimeError);
    },
  );

  it("agentDir 对含分隔符的 id 抛错", () => {
    const ctx = { root: "/tmp/lime-root", ownerId: "local" };

    expect(() => agentDir(ctx, "../outside")).toThrow(LimeError);
    expect(() => agentDir(ctx, "nested/demo")).toThrow(LimeError);
  });
});

describe("isInside", () => {
  it("识别目录内的路径", () => {
    expect(isInside("/a/b", "/a/b/c")).toBe(true);
    expect(isInside("/a/b", "/a/b/c/../d")).toBe(true);
    expect(isInside("/a/b", "/a/b")).toBe(true);
  });

  it("不把相似前缀当成目录内", () => {
    expect(isInside("/a/b", "/a/bc")).toBe(false);
    expect(isInside("/a/b", "/a/bc/file")).toBe(false);
  });

  it("拒绝父目录和绝对路径逃逸", () => {
    expect(isInside("/a/b", "/a")).toBe(false);
    expect(isInside("/a/b", "/a/b/../c")).toBe(false);
    expect(isInside("base", "/base/x")).toBe(false);
  });
});

describe("ensureRoot", () => {
  it("创建根目录下的约定目录且可重复执行", async () => {
    const temp = await createTempRoot();
    const ctx = temp.ctx;

    await ensureRoot(ctx);
    await ensureRoot(ctx);

    for (const dir of [agentsDir(ctx), sharedDir(ctx), trashDir(ctx)]) {
      expect((await stat(dir)).isDirectory()).toBe(true);
    }
  });

  it("根目录不存在时一并创建", async () => {
    const temp = await createTempRoot();
    const ctx = { root: join(temp.root, "nested", "root"), ownerId: "local" };

    await ensureRoot(ctx);

    expect((await stat(ctx.root)).isDirectory()).toBe(true);
    expect((await stat(agentsDir(ctx))).isDirectory()).toBe(true);
  });
});

describe("ensureDirs", () => {
  it("创建 Agent 的全部子目录且可重复执行", async () => {
    const temp = await createTempRoot();
    await ensureRoot(temp.ctx);

    await ensureDirs(temp.ctx, "demo");
    await ensureDirs(temp.ctx, "demo");

    const dir = agentDir(temp.ctx, "demo");
    for (const name of [
      "sessions",
      "workspace",
      "extensions",
      "skills",
      "library",
      "memory",
      "logs",
    ]) {
      expect((await stat(join(dir, name))).isDirectory()).toBe(true);
    }
  });

  it("ensureAgentDirsAt 作用于任意目录", async () => {
    const temp = await createTempRoot();
    const dir = join(temp.root, "custom-agent");

    await ensureAgentDirsAt(dir);

    expect((await stat(join(dir, "sessions"))).isDirectory()).toBe(true);
    expect((await stat(join(dir, "logs"))).isDirectory()).toBe(true);
  });
});

describe("cleanupStaleAgentTemps", () => {
  it("只删除超过 TTL 的临时目录和临时配置文件", async () => {
    const temp = await createTempRoot();
    const ctx = temp.ctx;
    await ensureRoot(ctx);

    const agents = agentsDir(ctx);
    const agent = join(agents, "demo");
    await mkdir(agent, { recursive: true });

    const staleDir = join(agents, ".tmp-stale");
    const freshDir = join(agents, ".tmp-fresh");
    const staleConfig = join(agent, ".agent.json.tmp-stale");
    const freshConfig = join(agent, ".agent.json.tmp-fresh");
    const normalConfig = join(agent, "agent.json");
    const legacyBuiltInConfig = join(
      agents,
      "direct-model",
      ".agent.json.tmp-stale",
    );

    await mkdir(staleDir);
    await mkdir(freshDir);
    await mkdir(join(agents, "direct-model"));
    await writeFile(staleConfig, "{}");
    await writeFile(freshConfig, "{}");
    await writeFile(normalConfig, "{}");
    await writeFile(legacyBuiltInConfig, "{}");

    const now = new Date("2026-06-01T12:00:00.000Z");
    const old = new Date(now.getTime() - 25 * 60 * 60 * 1000);
    const fresh = new Date(now.getTime() - 60 * 60 * 1000);
    for (const target of [staleDir, staleConfig, legacyBuiltInConfig]) {
      await utimes(target, old, old);
    }
    for (const target of [freshDir, freshConfig]) {
      await utimes(target, fresh, fresh);
    }

    await cleanupStaleAgentTemps(ctx, {
      now,
      ttlMs: 24 * 60 * 60 * 1000,
    });

    expect(await pathExists(staleDir)).toBe(false);
    expect(await pathExists(staleConfig)).toBe(false);
    expect(await pathExists(legacyBuiltInConfig)).toBe(true);
    expect(await pathExists(freshDir)).toBe(true);
    expect(await pathExists(freshConfig)).toBe(true);
    expect(await pathExists(normalConfig)).toBe(true);
  });

  it("数据根目录尚未创建时不报错", async () => {
    const temp = await createTempRoot();
    const ctx = { root: join(temp.root, "missing"), ownerId: "local" };

    await expect(cleanupStaleAgentTemps(ctx)).resolves.toBeUndefined();
  });
});
