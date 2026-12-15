import { Readable } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCommand } from "../src/cli/commands/run.js";
import { createAgent } from "../src/core/create.js";
import type {
  AgentRuntime,
  Invocation,
  InvocationResult,
} from "../src/core/runtime/types.js";
import type { ParsedCommand } from "../src/cli/args.js";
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

function fakeRuntime(
  result: Partial<InvocationResult> = {},
): { runtime: AgentRuntime; calls: Invocation[] } {
  const calls: Invocation[] = [];
  return {
    calls,
    runtime: {
      invoke: async (_spec, invocation) => {
        calls.push(invocation);
        return {
          runId: invocation.runId,
          status: "ok",
          output: "answer\n",
          stderr: "",
          exitCode: 0,
          ...result,
        };
      },
      open: async () => ({ exitCode: 0, sessionId: "agent-demo" }),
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

afterEach(() => {
  vi.restoreAllMocks();
});

describe("runCommand 一次性运行", () => {
  it("使用位置参数任务、默认不保存会话，并回显输出", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    const stderr = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    const { runtime, calls } = fakeRuntime();

    const exitCode = await runCommand(
      temp.ctx,
      command({ task: "  do it  " }),
      { runtime },
    );

    expect(exitCode).toBe(0);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      agentId: "demo",
      input: "do it",
      caller: { type: "user", id: "local" },
    });
    expect(calls[0]?.sessionId).toBeUndefined();
    expect(stdout).toHaveBeenCalledWith("answer\n");
    expect(stderr).not.toHaveBeenCalledWith("answer\n");
  });

  it("没有位置参数时从非 TTY stdin 读取任务", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const { runtime, calls } = fakeRuntime();

    await runCommand(temp.ctx, command(), {
      runtime,
      isTTY: false,
      stdin: Readable.from(["  from stdin  "]),
    });

    expect(calls[0]?.input).toBe("from stdin");
  });

  it("stdin 为空时报错且不调用 runtime", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const { runtime, calls } = fakeRuntime();

    await expect(
      runCommand(temp.ctx, command(), {
        runtime,
        isTTY: false,
        stdin: Readable.from([" \n "]),
      }),
    ).rejects.toMatchObject({ code: "EMPTY_TASK" });
    expect(calls).toEqual([]);
  });

  it("TTY 下没有任务文本时报错", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const { runtime, calls } = fakeRuntime();

    await expect(
      runCommand(temp.ctx, command(), { runtime, isTTY: true }),
    ).rejects.toMatchObject({ code: "MISSING_TASK" });
    expect(calls).toEqual([]);
  });

  it("--session 传给 invocation，并返回子进程退出码", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    const stderr = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    const { runtime, calls } = fakeRuntime({
      status: "error",
      output: "",
      stderr: "boom\n",
      exitCode: 4,
    });

    const exitCode = await runCommand(
      temp.ctx,
      command({ task: "hi", sessionId: "agent-demo-2" }),
      { runtime },
    );

    expect(exitCode).toBe(4);
    expect(calls[0]?.sessionId).toBe("agent-demo-2");
    expect(stderr).toHaveBeenCalledWith("boom\n");
  });
});
