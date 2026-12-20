import { createHash } from "node:crypto";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  defaultSessionId,
  listSessions,
  newSessionId,
  parseSessionFile,
  sessionScopeDir,
  validateSessionId,
} from "../src/sessions.js";
import { ensureDirs, sessionsDir } from "../src/paths.js";
import { createTempRoot } from "./helpers.js";

const HEADER = {
  type: "session",
  id: "agent-demo",
  timestamp: "2026-12-14T04:34:06.752Z",
};

async function writeSession(
  path: string,
  lines: unknown[],
): Promise<void> {
  await writeFile(
    path,
    lines.map((line) => JSON.stringify(line)).join("\n") + "\n",
    "utf8",
  );
}

describe("会话 id", () => {
  it("默认会话 id", () => {
    expect(defaultSessionId("demo")).toBe("agent-demo");
  });

  it("新会话 id 使用本地时间戳", () => {
    expect(
      newSessionId("demo", [], new Date(2026, 11, 14, 10, 20, 30)),
    ).toBe("agent-demo-20261214102030");
  });

  it("同一秒冲突时追加 4 位十六进制", () => {
    const now = new Date(2026, 11, 14, 10, 20, 30);
    const base = "agent-demo-20261214102030";

    const id = newSessionId("demo", [base], now);

    expect(id).not.toBe(base);
    expect(id).toMatch(/^agent-demo-20261214102030-[0-9a-f]{4}$/);
  });

  it("校验会话 id 的字符和首尾", () => {
    expect(() => validateSessionId("agent-demo")).not.toThrow();
    expect(() => validateSessionId("a.b_c-d")).not.toThrow();

    for (const value of ["", "-a", "a-", "a/b", "a b", ".a", "a."]) {
      expect(() => validateSessionId(value)).toThrow(/会话 id 非法/);
    }
  });
});

describe("parseSessionFile", () => {
  it("读取头信息，并以最后一条 session_info 的名称为准", async () => {
    const temp = await createTempRoot();
    const path = join(temp.root, "session.jsonl");
    await writeSession(path, [
      HEADER,
      { type: "session_info", name: "第一个名称" },
      {
        type: "message",
        message: { role: "user", content: "用户消息" },
      },
      { type: "session_info", name: "最终名称" },
    ]);

    expect(await parseSessionFile(path)).toEqual({
      id: "agent-demo",
      name: "最终名称",
      nameSource: "custom",
      createdAt: HEADER.timestamp,
      cwd: "",
      path,
    });
  });

  it("最后一条 session_info 为空或纯空白时清除自定义名称并恢复默认", async () => {
    const temp = await createTempRoot();
    const path = join(temp.root, "cleared.jsonl");
    await writeSession(path, [
      HEADER,
      {
        type: "message",
        message: { role: "user", content: "默认名称来源" },
      },
      { type: "session_info", name: "自定义名称" },
      { type: "session_info", name: "" },
    ]);

    expect(await parseSessionFile(path)).toMatchObject({
      name: "默认名称来源",
      nameSource: "default",
    });

    await writeSession(path, [
      HEADER,
      {
        type: "message",
        message: { role: "user", content: "默认名称来源" },
      },
      { type: "session_info", name: "自定义名称" },
      { type: "session_info", name: " \n\t " },
    ]);
    expect(await parseSessionFile(path)).toMatchObject({
      name: "默认名称来源",
      nameSource: "default",
    });
  });

  it("没有自定义名称时回退到文件名且 nameSource 为 default", async () => {
    const temp = await createTempRoot();
    const path = join(temp.root, "fallback-session.jsonl");
    await writeSession(path, [HEADER]);

    expect(await parseSessionFile(path)).toMatchObject({
      name: "fallback-session",
      nameSource: "default",
    });
  });

  it("读取会话头中的 cwd", async () => {
    const temp = await createTempRoot();
    const path = join(temp.root, "session.jsonl");
    await writeSession(path, [
      { ...HEADER, cwd: "/tmp/project" },
    ]);

    expect((await parseSessionFile(path))?.cwd).toBe("/tmp/project");
  });

  it("没有 session_info 时回退到第一条用户消息", async () => {
    const temp = await createTempRoot();
    const path = join(temp.root, "session.jsonl");
    await writeSession(path, [
      HEADER,
      {
        type: "message",
        message: { role: "assistant", content: "助手先说话" },
      },
      {
        type: "message",
        message: {
          role: "user",
          content: [
            { type: "text", text: "第一条\n用户" },
            { type: "tool_call", name: "x" },
            { type: "text", text: "消息" },
          ],
        },
      },
      {
        type: "message",
        message: { role: "user", content: "第二条用户消息" },
      },
    ]);

    const session = await parseSessionFile(path);
    expect(session?.name).toBe("第一条 用户 消息");
  });

  it("用户消息过长时截断到 80 个字符", async () => {
    const temp = await createTempRoot();
    const path = join(temp.root, "session.jsonl");
    const longText = "x".repeat(120);
    await writeSession(path, [
      HEADER,
      { type: "message", message: { role: "user", content: longText } },
    ]);

    const session = await parseSessionFile(path);
    expect(session?.name).toHaveLength(80);
    expect(session?.name?.endsWith("…")).toBe(true);
  });

  it("没有名称和用户消息时回退到文件名", async () => {
    const temp = await createTempRoot();
    const path = join(
      temp.root,
      "2026-12-14T04-34-06-752Z_agent-demo.jsonl",
    );
    await writeSession(path, [HEADER]);

    expect((await parseSessionFile(path))?.name).toBe(
      "2026-12-14T04-34-06-752Z_agent-demo",
    );
  });

  it("首行不是合法头信息时返回 undefined", async () => {
    const temp = await createTempRoot();
    const path = join(temp.root, "bad.jsonl");

    await writeFile(path, "{bad json\n", "utf8");
    expect(await parseSessionFile(path)).toBeUndefined();

    await writeSession(path, [{ type: "message", id: "x" }]);
    expect(await parseSessionFile(path)).toBeUndefined();

    expect(
      await parseSessionFile(join(temp.root, "missing.jsonl")),
    ).toBeUndefined();
  });
});

describe("会话作用域", () => {
  it("workspace 使用根目录，项目目录使用 hash 子目录", async () => {
    const temp = await createTempRoot();
    await ensureDirs(temp.ctx, "demo");
    const workspace = await realpath(
      join(temp.root, "agents", "demo", "workspace"),
    );
    const project = join(temp.root, "project");
    await mkdir(project, { recursive: true });
    const canonicalProject = await realpath(project);

    expect(sessionScopeDir(temp.ctx, "demo", workspace)).toBe(
      sessionsDir(temp.ctx, "demo"),
    );

    const expectedKey = createHash("sha256")
      .update(canonicalProject)
      .digest("hex")
      .slice(0, 16);
    expect(sessionScopeDir(temp.ctx, "demo", canonicalProject)).toBe(
      join(sessionsDir(temp.ctx, "demo"), "scopes", expectedKey),
    );
    // 传入未规范化的同一路径也会落到同一个作用域。
    expect(sessionScopeDir(temp.ctx, "demo", project)).toBe(
      join(sessionsDir(temp.ctx, "demo"), "scopes", expectedKey),
    );
  });
});

describe("listSessions", () => {
  it("合并根目录和项目作用域，并可只列出指定工作目录", async () => {
    const temp = await createTempRoot();
    await ensureDirs(temp.ctx, "demo");
    const workspace = await realpath(
      join(temp.root, "agents", "demo", "workspace"),
    );
    const projectA = join(temp.root, "project-a");
    const projectB = join(temp.root, "project-b");
    await mkdir(projectA, { recursive: true });
    await mkdir(projectB, { recursive: true });
    const canonicalA = await realpath(projectA);
    const canonicalB = await realpath(projectB);

    const rootDir = sessionsDir(temp.ctx, "demo");
    const dirA = sessionScopeDir(temp.ctx, "demo", canonicalA);
    const dirB = sessionScopeDir(temp.ctx, "demo", canonicalB);
    await mkdir(rootDir, { recursive: true });
    await mkdir(dirA, { recursive: true });
    await mkdir(dirB, { recursive: true });

    await writeSession(join(rootDir, "workspace.jsonl"), [
      {
        ...HEADER,
        id: "agent-workspace",
        timestamp: "2026-12-13T00:00:00.000Z",
        cwd: workspace,
      },
    ]);
    await writeSession(join(dirA, "a.jsonl"), [
      {
        ...HEADER,
        id: "agent-a",
        timestamp: "2026-12-15T00:00:00.000Z",
        cwd: canonicalA,
      },
    ]);
    await writeSession(join(dirB, "b.jsonl"), [
      {
        ...HEADER,
        id: "agent-b",
        timestamp: "2026-12-14T00:00:00.000Z",
        cwd: canonicalB,
      },
    ]);

    const all = await listSessions(temp.ctx, "demo");
    expect(all.map((session) => session.id)).toEqual([
      "agent-a",
      "agent-b",
      "agent-workspace",
    ]);

    const onlyA = await listSessions(temp.ctx, "demo", { cwd: canonicalA });
    expect(onlyA).toHaveLength(1);
    expect(onlyA[0]).toMatchObject({ id: "agent-a", cwd: canonicalA });

    const onlyWorkspace = await listSessions(temp.ctx, "demo", {
      cwd: workspace,
    });
    expect(onlyWorkspace.map((session) => session.id)).toEqual([
      "agent-workspace",
    ]);
  });

  it("跳过非会话文件并按时间倒序", async () => {
    const temp = await createTempRoot();
    const dir = sessionsDir(temp.ctx, "demo");
    await mkdir(dir, { recursive: true });

    await writeSession(join(dir, "old.jsonl"), [
      { ...HEADER, id: "agent-old", timestamp: "2026-12-13T00:00:00.000Z" },
    ]);
    await writeSession(join(dir, "new.jsonl"), [
      { ...HEADER, id: "agent-new", timestamp: "2026-12-15T00:00:00.000Z" },
    ]);
    await writeSession(join(dir, "bad.jsonl"), [{ type: "message" }]);
    await writeSession(join(dir, ".tmp.jsonl"), [HEADER]);
    await writeFile(join(dir, "notes.txt"), "hello", "utf8");

    const sessions = await listSessions(temp.ctx, "demo");

    expect(sessions.map((session) => session.id)).toEqual([
      "agent-new",
      "agent-old",
    ]);
  });

  it("目录不存在时返回空列表", async () => {
    const temp = await createTempRoot();
    expect(await listSessions(temp.ctx, "demo")).toEqual([]);
  });
});
