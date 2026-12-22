import {
  lstat,
  mkdir,
  readFile,
  readdir,
  readlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  LimeError,
  createAgent,
  type AgentRuntime,
  type CoreContext,
  type Invocation,
  type InvocationResult,
} from "@lime/core";
import type { ParsedCommand } from "../src/cli/args.js";
import { agentsCommand } from "../src/cli/commands/agents.js";
import { copyCommand } from "../src/cli/commands/copy.js";
import { editCommand } from "../src/cli/commands/edit.js";
import { newCommand } from "../src/cli/commands/new.js";
import { removeCommand } from "../src/cli/commands/remove.js";
import { runCommand } from "../src/cli/commands/run.js";
import { showCommand } from "../src/cli/commands/show.js";
import { syncCommand } from "../src/cli/commands/sync.js";
import { createTempRoot } from "./helpers.js";

type RunCommand = Extract<ParsedCommand, { kind: "run" }>;

function runSpec(overrides: Partial<RunCommand> = {}): RunCommand {
  return {
    kind: "run",
    id: "direct-model",
    mode: "open",
    newSession: false,
    list: false,
    json: false,
    here: false,
    ...overrides,
  };
}

function captureOutput(): {
  stdout: string[];
  stderr: string[];
  output: () => string;
  error: () => string;
} {
  const stdout: string[] = [];
  const stderr: string[] = [];
  vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
    stdout.push(String(chunk));
    return true;
  });
  vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    stderr.push(String(chunk));
    return true;
  });
  return {
    stdout,
    stderr,
    output: () => stdout.join(""),
    error: () => stderr.join(""),
  };
}

async function snapshotTree(
  root: string,
): Promise<Record<string, string | null>> {
  const result: Record<string, string | null> = {};

  async function walk(dir: string, prefix: string): Promise<void> {
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return;
      }
      throw error;
    }

    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        result[`${relative}/`] = null;
        await walk(full, relative);
      } else if (entry.isSymbolicLink()) {
        result[relative] = `symlink:${await readlink(full)}`;
      } else if (entry.isFile()) {
        result[relative] = await readFile(full, "utf8");
      } else {
        result[relative] = (await lstat(full)).isFile() ? "file" : "other";
      }
    }
  }

  await walk(root, "");
  return result;
}

async function createLegacyDirectModel(root: string): Promise<void> {
  const dir = join(root, "agents", "direct-model");
  await mkdir(join(dir, "workspace"), { recursive: true });
  await writeFile(
    join(dir, "agent.json"),
    JSON.stringify({
      id: "direct-model",
      name: "旧用户直连",
      description: "旧数据中的同名目录",
      model: "anthropic/claude-sonnet-5",
      prompt: "legacy prompt",
    }),
    "utf8",
  );
  await writeFile(join(dir, "workspace", "legacy.txt"), "保留", "utf8");
}

async function captureLimeError(promise: Promise<unknown>): Promise<LimeError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(LimeError);
    return error as LimeError;
  }
  throw new Error("预期抛出 LimeError，但命令成功返回。");
}

function fakeRuntime(): {
  runtime: AgentRuntime;
  open: ReturnType<typeof vi.fn>;
  invoke: ReturnType<typeof vi.fn>;
} {
  const open = vi.fn(async () => ({ exitCode: 0, sessionId: "unused" }));
  const invoke = vi.fn(
    async (
      _spec: unknown,
      invocation: Invocation,
    ): Promise<InvocationResult> => ({
      runId: invocation.runId,
      status: "ok",
      output: "",
      exitCode: 0,
    }),
  );
  return {
    runtime: { open, invoke },
    open,
    invoke,
  };
}

async function createDemo(ctx: CoreContext, id = "demo"): Promise<void> {
  await createAgent(ctx, {
    id,
    model: "anthropic/claude-sonnet-5",
    prompt: "hello",
  });
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("CLI 内置 Agent 列表与查看", () => {
  it("agents 把直连模型排在用户 Agent 前并显示图标和内置只读标识", async () => {
    const temp = await createTempRoot();
    await createLegacyDirectModel(temp.root);
    await createDemo(temp.ctx, "beta");
    await createDemo(temp.ctx, "alpha");
    const capture = captureOutput();
    const before = await snapshotTree(temp.root);

    await agentsCommand(temp.ctx);

    const output = capture.output();
    expect(output).toContain("💬");
    expect(output).toContain("直连模型");
    expect(output).toContain("内置/只读");
    expect(output).not.toContain("旧用户直连");
    expect(output.indexOf("direct-model")).toBeLessThan(
      output.indexOf("alpha"),
    );
    expect(output.indexOf("alpha")).toBeLessThan(output.indexOf("beta"));
    expect(
      output
        .split("\n")
        .filter((line) => line.includes("direct-model")),
    ).toHaveLength(1);
    expect(await snapshotTree(temp.root)).toEqual(before);
  });

  it("agents 在数据根目录为空时仍列出直连模型且不创建目录", async () => {
    const temp = await createTempRoot();
    const capture = captureOutput();
    const before = await snapshotTree(temp.root);

    await agentsCommand(temp.ctx);

    const output = capture.output();
    expect(output).toContain("direct-model");
    expect(output).toContain("💬");
    expect(output).toContain("直连模型");
    expect(output).toContain("内置/只读");
    expect(await snapshotTree(temp.root)).toEqual(before);
  });

  it("show direct-model 输出只读内置描述而不是可编辑配置", async () => {
    const temp = await createTempRoot();
    await createLegacyDirectModel(temp.root);
    const capture = captureOutput();
    const before = await snapshotTree(temp.root);

    await showCommand(temp.ctx, "direct-model");

    const output = JSON.parse(capture.output()) as Record<string, unknown>;
    expect(output).toEqual({
      id: "direct-model",
      name: "直连模型",
      description: "直接调用大模型，不加载工具、技能或系统提示词",
      icon: "💬",
      builtIn: true,
      readOnly: true,
      feature: "direct-model",
    });
    expect(output).not.toHaveProperty("model");
    expect(output).not.toHaveProperty("prompt");
    expect(capture.output()).not.toContain("legacy prompt");
    expect(await snapshotTree(temp.root)).toEqual(before);
  });

  it("show direct-model 在数据根目录为空时也可读取且不创建目录", async () => {
    const temp = await createTempRoot();
    const capture = captureOutput();
    const before = await snapshotTree(temp.root);

    await showCommand(temp.ctx, "direct-model");

    expect(JSON.parse(capture.output())).toMatchObject({
      id: "direct-model",
      builtIn: true,
      readOnly: true,
    });
    expect(await snapshotTree(temp.root)).toEqual(before);
  });
});

describe("CLI 内置 Agent 只读拒绝", () => {
  const readOnlyCommands: Array<
    [string, (ctx: CoreContext) => Promise<void>]
  > = [
    ["edit", (ctx) => editCommand(ctx, "direct-model")],
    [
      "copy 源",
      (ctx) =>
        copyCommand(ctx, "direct-model", "copied", undefined, {
          isTTY: false,
        }),
    ],
    ["remove", (ctx) => removeCommand(ctx, "direct-model")],
    ["sync", (ctx) => syncCommand(ctx, "direct-model")],
  ];

  it.each(readOnlyCommands)(
    "%s direct-model 返回中文只读错误且不修改任何数据",
    async (_name, run) => {
      const temp = await createTempRoot();
      await createLegacyDirectModel(temp.root);
      const before = await snapshotTree(temp.root);

      const error = await captureLimeError(run(temp.ctx));

      expect(error.code).toBe("BUILTIN_AGENT_READ_ONLY");
      expect(error.exitCode).toBeGreaterThan(0);
      expect(error.message).toMatch(/内置 Agent.*直连模型.*只读/);
      expect(await snapshotTree(temp.root)).toEqual(before);
    },
  );

  it("只读拒绝不依赖旧目录存在，也不会在空数据根目录中创建文件", async () => {
    for (const [name, run] of readOnlyCommands) {
      const temp = await createTempRoot();
      const before = await snapshotTree(temp.root);

      const error = await captureLimeError(run(temp.ctx));

      expect(error.code, name).toBe("BUILTIN_AGENT_READ_ONLY");
      expect(error.exitCode, name).toBeGreaterThan(0);
      expect(error.message, name).toMatch(/内置 Agent.*直连模型.*只读/);
      expect(await snapshotTree(temp.root), name).toEqual(before);
    }
  });
});

describe("CLI 保留的 direct-model 目标 id", () => {
  it("copy 到 direct-model 在询问名称前即返回中文保留 id 错误", async () => {
    const temp = await createTempRoot();
    await createLegacyDirectModel(temp.root);
    await createDemo(temp.ctx, "source");
    const before = await snapshotTree(temp.root);

    const error = await captureLimeError(
      copyCommand(temp.ctx, "source", "direct-model", undefined, {
        isTTY: false,
      }),
    );

    expect(error.code).toBe("BUILTIN_AGENT_ID_RESERVED");
    expect(error.exitCode).toBeGreaterThan(0);
    expect(error.message).toMatch(/direct-model.*已被内置 Agent.*直连模型.*占用/);
    expect(await snapshotTree(temp.root)).toEqual(before);
  });

  it("new direct-model 在向导和参数处理前即拒绝且不覆盖旧目录", async () => {
    const temp = await createTempRoot();
    await createLegacyDirectModel(temp.root);
    const before = await snapshotTree(temp.root);
    const wizard = vi.fn(async () => {
      throw new Error("不应启动向导");
    });

    const error = await captureLimeError(
      newCommand(
        temp.ctx,
        "direct-model",
        {},
        { isTTY: true, wizard },
      ),
    );

    expect(error.code).toBe("BUILTIN_AGENT_ID_RESERVED");
    expect(error.exitCode).toBeGreaterThan(0);
    expect(error.message).toMatch(/direct-model.*已被内置 Agent.*直连模型.*占用/);
    expect(wizard).not.toHaveBeenCalled();
    expect(await snapshotTree(temp.root)).toEqual(before);
  });

  it("new direct-model 在空数据根目录中不创建 Agent", async () => {
    const temp = await createTempRoot();
    const before = await snapshotTree(temp.root);

    const error = await captureLimeError(
      newCommand(
        temp.ctx,
        "direct-model",
        {
          model: "anthropic/claude-sonnet-5",
          prompt: "覆盖内置条目",
        },
        { isTTY: false },
      ),
    );

    expect(error.code).toBe("BUILTIN_AGENT_ID_RESERVED");
    expect(await snapshotTree(temp.root)).toEqual(before);
  });
});

describe("CLI 运行内置 Agent 不适用", () => {
  it.each<[string, Partial<RunCommand>, { isTTY?: boolean }]>([
    ["打开会话", { mode: "open" }, {}],
    ["新建会话", { mode: "open", newSession: true }, {}],
    ["列出会话", { mode: "open", list: true }, {}],
    ["JSON 列出会话", { mode: "open", list: true, json: true }, {}],
    ["一次性运行", { mode: "invoke", task: "hello" }, {}],
    ["指定会话运行", { mode: "invoke", task: "hello", sessionId: "s1" }, {}],
    ["缺少任务文本", { mode: "invoke" }, { isTTY: true }],
  ])(
    "run direct-model %s 返回中文不适用错误且不调用 runtime 或创建会话",
    async (_label, overrides, commandOptions) => {
      const temp = await createTempRoot();
      await createLegacyDirectModel(temp.root);
      const before = await snapshotTree(temp.root);
      const { runtime, open, invoke } = fakeRuntime();

      const error = await captureLimeError(
        runCommand(temp.ctx, runSpec(overrides), {
          runtime,
          ...commandOptions,
        }),
      );

      expect(error.code).toBe("BUILTIN_AGENT_RUN_NOT_APPLICABLE");
      expect(error.exitCode).toBeGreaterThan(0);
      expect(error.message).toMatch(/内置 Agent.*直连模型.*不适用/);
      expect(open).not.toHaveBeenCalled();
      expect(invoke).not.toHaveBeenCalled();
      expect(await snapshotTree(temp.root)).toEqual(before);
    },
  );

  it("run direct-model 在空数据根目录中不创建任何目录或日志", async () => {
    const temp = await createTempRoot();
    const before = await snapshotTree(temp.root);
    const { runtime, open, invoke } = fakeRuntime();

    const error = await captureLimeError(
      runCommand(temp.ctx, runSpec({ mode: "invoke", task: "hello" }), {
        runtime,
      }),
    );

    expect(error.code).toBe("BUILTIN_AGENT_RUN_NOT_APPLICABLE");
    expect(open).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(await snapshotTree(temp.root)).toEqual(before);
  });
});
