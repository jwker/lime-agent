import { mkdir, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCommand } from "../src/cli/commands/run.js";
import type { ParsedCommand } from "../src/cli/args.js";
import { createAgent } from "../src/core/create.js";
import { sessionsDir } from "../src/core/paths.js";
import { sessionScopeDir } from "../src/core/sessions.js";
import type {
  AgentRuntime,
  InvocationResult,
} from "../src/core/runtime/types.js";
import { createTempRoot } from "./helpers.js";

type RunCommand = Extract<ParsedCommand, { kind: "run" }>;

function command(overrides: Partial<RunCommand> = {}): RunCommand {
  return {
    kind: "run",
    id: "demo",
    mode: "open",
    newSession: false,
    list: false,
    json: false,
    here: false,
    ...overrides,
  };
}

function fakeRuntime(): {
  runtime: AgentRuntime;
  opened: string[];
} {
  const opened: string[] = [];
  return {
    opened,
    runtime: {
      invoke: async (_spec, invocation): Promise<InvocationResult> => ({
        runId: invocation.runId,
        status: "ok",
        output: "",
        exitCode: 0,
      }),
      open: async (_spec, sessionId) => {
        opened.push(sessionId);
        return { exitCode: 0, sessionId };
      },
    },
  };
}

async function createDemo(ctx: Parameters<typeof createAgent>[0]) {
  await createAgent(ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "hello",
  });
}

async function writeSession(
  path: string,
  header: Record<string, unknown>,
  extra: unknown[] = [],
): Promise<void> {
  await writeFile(
    path,
    [header, ...extra].map((line) => JSON.stringify(line)).join("\n") + "\n",
    "utf8",
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("runCommand 会话管理", () => {
  it("--list --json 输出会话数组", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const dir = sessionsDir(temp.ctx, "demo");
    await writeSession(join(dir, "old.jsonl"), {
      type: "session",
      id: "agent-old",
      timestamp: "2026-12-13T00:00:00.000Z",
      cwd: "/tmp/old",
    });
    await writeSession(join(dir, "new.jsonl"), {
      type: "session",
      id: "agent-new",
      timestamp: "2026-12-15T00:00:00.000Z",
      cwd: "/tmp/new",
    });

    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);

    expect(
      await runCommand(temp.ctx, command({ list: true, json: true })),
    ).toBe(0);

    const output = stdout.mock.calls.map((call) => String(call[0])).join("");
    const sessions = JSON.parse(output) as Array<{
      id: string;
      name: string;
      cwd: string;
    }>;
    expect(sessions.map((session) => session.id)).toEqual([
      "agent-new",
      "agent-old",
    ]);
    expect(sessions[0]?.name).toBe("new");
    expect(sessions[0]?.cwd).toBe("/tmp/new");
  });

  it("--list 显示所有作用域，--here --list 只显示启动目录作用域", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const project = join(temp.root, "project");
    await mkdir(project);
    const canonicalProject = await realpath(project);
    const workspace = await realpath(
      join(temp.root, "agents", "demo", "workspace"),
    );

    const rootDir = sessionsDir(temp.ctx, "demo");
    const projectDir = sessionScopeDir(temp.ctx, "demo", canonicalProject);
    await mkdir(projectDir, { recursive: true });
    await writeSession(join(rootDir, "workspace.jsonl"), {
      type: "session",
      id: "agent-workspace",
      timestamp: "2026-12-14T00:00:00.000Z",
      cwd: workspace,
    });
    await writeSession(join(projectDir, "project.jsonl"), {
      type: "session",
      id: "agent-project",
      timestamp: "2026-12-15T00:00:00.000Z",
      cwd: canonicalProject,
    });

    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);

    await runCommand(temp.ctx, command({ list: true, json: true }));
    const all = JSON.parse(
      stdout.mock.calls.map((call) => String(call[0])).join(""),
    ) as Array<{ id: string; cwd: string }>;
    expect(all.map((session) => session.id).sort()).toEqual([
      "agent-project",
      "agent-workspace",
    ]);
    expect(all.find((session) => session.id === "agent-project")?.cwd).toBe(
      canonicalProject,
    );

    stdout.mockClear();
    await runCommand(
      temp.ctx,
      command({ list: true, json: true, here: true }),
      { launchDirectory: project },
    );
    const here = JSON.parse(
      stdout.mock.calls.map((call) => String(call[0])).join(""),
    ) as Array<{ id: string; cwd: string }>;
    expect(here).toHaveLength(1);
    expect(here[0]).toMatchObject({
      id: "agent-project",
      cwd: canonicalProject,
    });
  });

  it("--list 输出表格，空列表给出提示", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);

    await runCommand(temp.ctx, command({ list: true }));
    expect(
      stdout.mock.calls.map((call) => String(call[0])).join(""),
    ).toContain("暂无会话。");

    await writeSession(join(sessionsDir(temp.ctx, "demo"), "s1.jsonl"), {
      type: "session",
      id: "agent-demo",
      timestamp: "2026-12-14T04:34:06.752Z",
    });
    stdout.mockClear();

    await runCommand(temp.ctx, command({ list: true }));
    const table = stdout.mock.calls.map((call) => String(call[0])).join("");
    expect(table).toContain("ID");
    expect(table).toContain("CWD");
    expect(table).toContain("agent-demo");
    expect(table).toContain("s1");
  });

  it("--new 生成新会话 id 并写到 stderr", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const stderr = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    const { runtime, opened } = fakeRuntime();

    const exitCode = await runCommand(
      temp.ctx,
      command({ newSession: true }),
      { runtime },
    );

    expect(exitCode).toBe(0);
    expect(opened).toHaveLength(1);
    expect(opened[0]).toMatch(/^agent-demo-\d{14}(-[0-9a-f]{4})?$/);
    expect(stderr).toHaveBeenCalledWith(`新会话：${opened[0]}\n`);
  });

  it("--new 的会话 id 查重只看当前工作目录作用域", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 15, 12, 0, 0));
    const base = "agent-demo-20261215120000";
    const project = join(temp.root, "project");
    await mkdir(project);
    const canonicalProject = await realpath(project);

    await writeSession(join(sessionsDir(temp.ctx, "demo"), "root.jsonl"), {
      type: "session",
      id: base,
      timestamp: "2026-12-15T04:00:00.000Z",
      cwd: "/tmp/workspace",
    });
    const { runtime, opened } = fakeRuntime();

    await runCommand(
      temp.ctx,
      command({ newSession: true, here: true }),
      { runtime, launchDirectory: project },
    );
    expect(opened).toEqual([base]);

    const projectDir = sessionScopeDir(temp.ctx, "demo", canonicalProject);
    await mkdir(projectDir, { recursive: true });
    await writeSession(join(projectDir, "existing.jsonl"), {
      type: "session",
      id: base,
      timestamp: "2026-12-15T04:00:01.000Z",
      cwd: canonicalProject,
    });

    await runCommand(
      temp.ctx,
      command({ newSession: true, here: true }),
      { runtime, launchDirectory: project },
    );
    expect(opened[1]).toMatch(new RegExp(`^${base}-[0-9a-f]{4}$`));
  });

  it("--session 打开指定会话", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const { runtime, opened } = fakeRuntime();

    await runCommand(
      temp.ctx,
      command({ sessionId: "agent-demo-2" }),
      { runtime },
    );

    expect(opened).toEqual(["agent-demo-2"]);
  });

  it("默认打开 agent-<id> 会话", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const { runtime, opened } = fakeRuntime();

    await runCommand(temp.ctx, command(), { runtime });

    expect(opened).toEqual(["agent-demo"]);
  });
});
