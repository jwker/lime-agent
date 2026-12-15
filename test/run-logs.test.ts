import { mkdir, readFile, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCommand } from "../src/cli/commands/run.js";
import type { ParsedCommand } from "../src/cli/args.js";
import { createAgent } from "../src/core/create.js";
import { logsDir, workspaceDir } from "../src/core/paths.js";
import type {
  AgentRuntime,
  Invocation,
  InvocationResult,
} from "../src/core/runtime/types.js";
import { createTempRoot } from "./helpers.js";

type RunCommand = Extract<ParsedCommand, { kind: "run" }>;

function command(overrides: Partial<RunCommand> = {}): RunCommand {
  return {
    kind: "run",
    id: "demo",
    mode: "invoke",
    newSession: false,
    list: false,
    json: false,
    here: false,
    ...overrides,
  };
}

async function createDemo(ctx: Parameters<typeof createAgent>[0]) {
  await createAgent(ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "hello",
  });
}

async function readRecords(
  path: string,
): Promise<Array<Record<string, unknown>>> {
  return (await readFile(path, "utf8"))
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("run 命令日志", () => {
  it("headless 运行写 JSONL 和 stdout/stderr 文件", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const calls: Invocation[] = [];
    const runtime: AgentRuntime = {
      invoke: async (_spec, invocation): Promise<InvocationResult> => {
        calls.push(invocation);
        return {
          runId: invocation.runId,
          status: "ok",
          output: "回答\n",
          stderr: "警告\n",
          exitCode: 0,
        };
      },
      open: async () => ({ exitCode: 0, sessionId: "agent-demo" }),
    };

    expect(
      await runCommand(temp.ctx, command({ task: "hi" }), { runtime }),
    ).toBe(0);

    const dir = logsDir(temp.ctx, "demo");
    const entries = (await readdir(dir)).sort();
    expect(entries).toHaveLength(3);

    const jsonl = entries.find((name) => name.endsWith(".jsonl"));
    expect(jsonl).toBeDefined();
    const records = await readRecords(join(dir, jsonl!));
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
    expect(records[0]).toMatchObject({
      event: "run_start",
      mode: "headless",
      agentId: "demo",
      cwd: workspace,
      projectTrust: "ignore",
    });
    expect(records[0]?.sessionId).toBeUndefined();
    expect(records[0]?.runId).toBe(calls[0]?.runId);
    expect(calls[0]).toMatchObject({
      workingDirectory: workspace,
      projectTrust: "ignore",
    });

    const stdoutPath = join(dir, `${calls[0]!.runId}.stdout.log`);
    const stderrPath = join(dir, `${calls[0]!.runId}.stderr.log`);
    expect(records[1]).toEqual({
      runId: calls[0]?.runId,
      event: "run_end",
      endedAt: expect.any(String),
      exitCode: 0,
      stdoutPath,
      stderrPath,
      stdoutBytes: Buffer.byteLength("回答\n", "utf8"),
      stderrBytes: Buffer.byteLength("警告\n", "utf8"),
    });
    expect(await readFile(stdoutPath, "utf8")).toBe("回答\n");
    expect(await readFile(stderrPath, "utf8")).toBe("警告\n");
  });

  it("交互式运行只记录开始和结束", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);

    const runtime: AgentRuntime = {
      invoke: async (_spec, invocation): Promise<InvocationResult> => ({
        runId: invocation.runId,
        status: "ok",
        output: "",
        exitCode: 0,
      }),
      open: async (_spec, sessionId) => ({ exitCode: 2, sessionId }),
    };

    expect(
      await runCommand(
        temp.ctx,
        command({ mode: "open", sessionId: "agent-demo-2" }),
        { runtime },
      ),
    ).toBe(2);

    const dir = logsDir(temp.ctx, "demo");
    const entries = await readdir(dir);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.endsWith(".jsonl")).toBe(true);

    const records = await readRecords(join(dir, entries[0]!));
    expect(records[0]).toMatchObject({
      event: "run_start",
      mode: "interactive",
      agentId: "demo",
      sessionId: "agent-demo-2",
      cwd: await realpath(workspaceDir(temp.ctx, "demo")),
      projectTrust: "ignore",
    });
    expect(records[1]).toMatchObject({
      event: "run_end",
      exitCode: 2,
    });
  });

  it("--here 运行记录项目目录和 approve", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const project = join(temp.root, "project");
    await mkdir(project);
    const canonicalProject = await realpath(project);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const calls: Invocation[] = [];
    const runtime: AgentRuntime = {
      invoke: async (_spec, invocation): Promise<InvocationResult> => {
        calls.push(invocation);
        return {
          runId: invocation.runId,
          status: "ok",
          output: "",
          exitCode: 0,
        };
      },
      open: async () => ({ exitCode: 0, sessionId: "agent-demo" }),
    };

    expect(
      await runCommand(
        temp.ctx,
        command({ task: "hi", here: true }),
        { runtime, launchDirectory: project },
      ),
    ).toBe(0);

    expect(calls[0]).toMatchObject({
      workingDirectory: canonicalProject,
      projectTrust: "approve",
    });
    const dir = logsDir(temp.ctx, "demo");
    const entries = await readdir(dir);
    const jsonl = entries.find((name) => name.endsWith(".jsonl"));
    const records = await readRecords(join(dir, jsonl!));
    expect(records[0]).toMatchObject({
      event: "run_start",
      cwd: canonicalProject,
      projectTrust: "approve",
    });
  });

  it("--here 指向 workspace 时日志和运行时收到的有效信任为 ignore", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const calls: Invocation[] = [];
    const runtime: AgentRuntime = {
      invoke: async (_spec, invocation): Promise<InvocationResult> => {
        calls.push(invocation);
        return {
          runId: invocation.runId,
          status: "ok",
          output: "",
          exitCode: 0,
        };
      },
      open: async () => ({ exitCode: 0, sessionId: "agent-demo" }),
    };

    await runCommand(
      temp.ctx,
      command({ task: "hi", here: true }),
      { runtime, launchDirectory: workspace },
    );

    expect(calls[0]).toMatchObject({
      workingDirectory: workspace,
      projectTrust: "ignore",
    });
    const dir = logsDir(temp.ctx, "demo");
    const entries = await readdir(dir);
    const jsonl = entries.find((name) => name.endsWith(".jsonl"));
    const records = await readRecords(join(dir, jsonl!));
    expect(records[0]).toMatchObject({
      cwd: workspace,
      projectTrust: "ignore",
    });
  });

  it("runtime 抛错时仍记录 run_end", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);

    const runtime: AgentRuntime = {
      invoke: async () => {
        throw new Error("boom");
      },
      open: async () => ({ exitCode: 0, sessionId: "agent-demo" }),
    };

    await expect(
      runCommand(temp.ctx, command({ task: "hi" }), { runtime }),
    ).rejects.toThrow("boom");

    const dir = logsDir(temp.ctx, "demo");
    const entries = await readdir(dir);
    const records = await readRecords(join(dir, entries[0]!));
    expect(records[1]).toMatchObject({
      event: "run_end",
      exitCode: 1,
    });
  });
});
