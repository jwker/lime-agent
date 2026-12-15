import { EventEmitter } from "node:events";
import {
  chmod,
  mkdir,
  readFile,
  realpath,
  writeFile,
} from "node:fs/promises";
import { delimiter, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import { createAgent } from "../src/core/create.js";
import { ensureDirs, ensureRoot } from "../src/core/paths.js";
import { PiCliRuntime } from "../src/core/runtime/pi-cli.js";
import { sessionScopeDir } from "../src/core/sessions.js";
import type {
  AgentSpec,
  Invocation,
} from "../src/core/runtime/types.js";
import { runCommand } from "../src/cli/commands/run.js";
import { createTempRoot, pathExists } from "./helpers.js";

const SPEC: AgentSpec = {
  id: "demo",
  kind: "conversational",
  description: "",
  runtime: "pi-cli",
  model: "anthropic/claude-sonnet-5",
  thinking: "medium",
  tools: [],
  prompt: "SPEC",
  promptMode: "append",
  extensions: [],
  skills: [],
};

async function writeFakePi(
  root: string,
  body: string,
): Promise<string> {
  const bin = join(root, "bin");
  await mkdir(bin, { recursive: true });
  const path = join(bin, "pi");
  await writeFile(path, `#!/bin/sh\n${body}\n`, "utf8");
  await chmod(path, 0o755);
  return bin;
}

function envFor(bin: string, extra: Record<string, string> = {}) {
  return {
    ...process.env,
    PATH: `${bin}${delimiter}/bin${delimiter}/usr/bin`,
    PI_CODING_AGENT_DIR: join(bin, "..", "user-pi"),
    ...extra,
  };
}

async function waitForFile(path: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await pathExists(path)) {
      return;
    }
    await delay(10);
  }
  throw new Error(`等待文件超时：${path}`);
}

describe("PiCliRuntime.open", () => {
  it("用正确的参数和 cwd 启动 pi，并返回退出码", async () => {
    const temp = await createTempRoot();
    await ensureRoot(temp.ctx);
    await ensureDirs(temp.ctx, "demo");

    const logPath = join(temp.root, "pi.log");
    const bin = await writeFakePi(
      temp.root,
      `{
  printf 'cwd=%s\\n' "$PWD"
  for arg in "$@"; do printf 'arg=%s\\n' "$arg"; done
} > "$FAKE_PI_LOG"
exit 7`,
    );

    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(bin, { FAKE_PI_LOG: logPath }),
    });
    const result = await runtime.open(SPEC, "agent-demo");

    expect(result).toEqual({ exitCode: 7, sessionId: "agent-demo" });

    const lines = (await readFile(logPath, "utf8")).trim().split("\n");
    const workspace = await realpath(
      join(temp.root, "agents", "demo", "workspace"),
    );
    expect(lines[0]).toBe(`cwd=${workspace}`);
    expect(lines.slice(1)).toEqual([
      "arg=--session-id",
      "arg=agent-demo",
      "arg=--session-dir",
      `arg=${join(temp.root, "agents", "demo", "sessions")}`,
      "arg=--model",
      "arg=anthropic/claude-sonnet-5",
      "arg=--thinking",
      "arg=medium",
      "arg=--no-tools",
      "arg=--no-approve",
    ]);
  });

  it("在项目目录运行时使用项目 cwd、作用域会话目录和 --approve", async () => {
    const temp = await createTempRoot();
    await ensureRoot(temp.ctx);
    await ensureDirs(temp.ctx, "demo");
    const project = join(temp.root, "project");
    await mkdir(join(project, ".pi"), { recursive: true });
    const canonicalProject = await realpath(project);
    const projectSystem = join(canonicalProject, ".pi", "SYSTEM.md");
    await writeFile(projectSystem, "PROJECT\n", "utf8");

    const logPath = join(temp.root, "pi.log");
    const bin = await writeFakePi(
      temp.root,
      `{
  printf 'cwd=%s\\n' "$PWD"
  for arg in "$@"; do printf 'arg=%s\\n' "$arg"; done
} > "$FAKE_PI_LOG"
exit 0`,
    );
    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(bin, { FAKE_PI_LOG: logPath }),
    });

    const result = await runtime.open(SPEC, "agent-demo", {
      workingDirectory: project,
      projectTrust: "approve",
    });

    expect(result.exitCode).toBe(0);
    const lines = (await readFile(logPath, "utf8")).trim().split("\n");
    expect(lines[0]).toBe(`cwd=${canonicalProject}`);
    expect(lines).toContain("arg=--system-prompt");
    expect(lines).toContain(`arg=${projectSystem}`);
    expect(lines.at(-1)).toBe("arg=--approve");
    const sessionDirArg = lines.indexOf("arg=--session-dir");
    expect(lines[sessionDirArg + 1]).toBe(
      `arg=${sessionScopeDir(temp.ctx, "demo", canonicalProject)}`,
    );
  });

  it("拒绝非 pi-cli runtime 和非法会话 id", async () => {
    const temp = await createTempRoot();
    await ensureRoot(temp.ctx);
    await ensureDirs(temp.ctx, "demo");
    const bin = await writeFakePi(temp.root, "exit 0");
    const runtime = new PiCliRuntime(temp.ctx, { env: envFor(bin) });

    await expect(
      runtime.open({ ...SPEC, runtime: "command" }, "agent-demo"),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_RUNTIME" });

    await expect(
      runtime.open(SPEC, "../bad"),
    ).rejects.toMatchObject({ code: "INVALID_SESSION_ID" });
  });

  it("pi 不存在时返回未安装错误", async () => {
    const temp = await createTempRoot();
    await ensureRoot(temp.ctx);
    await ensureDirs(temp.ctx, "demo");
    const emptyBin = join(temp.root, "empty-bin");
    await mkdir(emptyBin);

    const runtime = new PiCliRuntime(temp.ctx, {
      env: { ...process.env, PATH: emptyBin },
    });

    await expect(runtime.open(SPEC, "agent-demo")).rejects.toMatchObject({
      code: "PI_NOT_FOUND",
    });
  });

  it.each([
    ["SIGTERM", "term", 42],
    ["SIGHUP", "hup", 43],
  ] as const)("把 %s 转发给子进程", async (signal, marker, exitCode) => {
    const temp = await createTempRoot();
    await ensureRoot(temp.ctx);
    await ensureDirs(temp.ctx, "demo");

    const signals = new EventEmitter();
    const readyPath = join(temp.root, "ready");
    const signalPath = join(temp.root, "signal");
    const bin = await writeFakePi(
      temp.root,
      `trap 'echo ${marker} >> "$FAKE_PI_SIGNAL"; exit ${exitCode}' TERM
trap 'echo hup >> "$FAKE_PI_SIGNAL"; exit 43' HUP
echo ready > "$FAKE_PI_READY"
i=0
while [ "$i" -lt 10 ]; do
  sleep 0.05
  i=$((i + 1))
done
exit 0`,
    );

    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(bin, {
        FAKE_PI_READY: readyPath,
        FAKE_PI_SIGNAL: signalPath,
      }),
      signals,
    });

    const pending = runtime.open(SPEC, "agent-demo");
    await waitForFile(readyPath);
    signals.emit(signal);

    await expect(pending).resolves.toEqual({
      exitCode,
      sessionId: "agent-demo",
    });
    expect(await readFile(signalPath, "utf8")).toContain(marker);
    expect(signals.listenerCount(signal)).toBe(0);
  });

  it("收到 SIGINT 时不转发，等待子进程自己退出", async () => {
    const temp = await createTempRoot();
    await ensureRoot(temp.ctx);
    await ensureDirs(temp.ctx, "demo");

    const signals = new EventEmitter();
    const readyPath = join(temp.root, "ready");
    const signalPath = join(temp.root, "signal");
    const bin = await writeFakePi(
      temp.root,
      `trap 'echo int >> "$FAKE_PI_SIGNAL"; exit 44' INT
echo ready > "$FAKE_PI_READY"
i=0
while [ "$i" -lt 10 ]; do
  sleep 0.05
  i=$((i + 1))
done
exit 0`,
    );

    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(bin, {
        FAKE_PI_READY: readyPath,
        FAKE_PI_SIGNAL: signalPath,
      }),
      signals,
    });

    const pending = runtime.open(SPEC, "agent-demo");
    await waitForFile(readyPath);
    signals.emit("SIGINT");

    await expect(pending).resolves.toEqual({
      exitCode: 0,
      sessionId: "agent-demo",
    });
    expect(await pathExists(signalPath)).toBe(false);
    expect(signals.listenerCount("SIGINT")).toBe(0);
  });
});

function invocation(overrides: Partial<Invocation> = {}): Invocation {
  return {
    agentId: "demo",
    input: "hello",
    caller: { type: "user", id: "local" },
    runId: "run-1",
    ...overrides,
  };
}

async function runtimeForInvoke(
  temp: Awaited<ReturnType<typeof createTempRoot>>,
  extra: Record<string, string> = {},
): Promise<{
  runtime: PiCliRuntime;
  logPath: string;
  stdinPath: string;
}> {
  await ensureRoot(temp.ctx);
  await ensureDirs(temp.ctx, "demo");

  const logPath = join(temp.root, "pi.log");
  const stdinPath = join(temp.root, "pi.stdin");
  const bin = await writeFakePi(
    temp.root,
    `printf '%s\\n' "$@" > "$FAKE_PI_LOG"
cat > "$FAKE_PI_STDIN"
printf 'OUT:%s' "$FAKE_PI_TEXT"
printf 'ERR:%s' "$FAKE_PI_TEXT" >&2
exit "\${FAKE_PI_EXIT:-0}"`,
  );

  return {
    runtime: new PiCliRuntime(temp.ctx, {
      env: envFor(bin, {
        FAKE_PI_LOG: logPath,
        FAKE_PI_STDIN: stdinPath,
        FAKE_PI_TEXT: "text",
        ...extra,
      }),
    }),
    logPath,
    stdinPath,
  };
}

describe("PiCliRuntime.invoke", () => {
  it("默认不保存会话，任务通过 stdin 传入", async () => {
    const temp = await createTempRoot();
    const { runtime, logPath, stdinPath } = await runtimeForInvoke(temp);

    const result = await runtime.invoke(
      SPEC,
      invocation({ input: "  hello  " }),
    );

    expect(result).toMatchObject({
      runId: "run-1",
      status: "ok",
      output: "OUT:text",
      stderr: "ERR:text",
      exitCode: 0,
    });
    expect(result.sessionId).toBeUndefined();
    expect(await readFile(stdinPath, "utf8")).toBe("hello");

    expect((await readFile(logPath, "utf8")).trim().split("\n")).toEqual([
      "-p",
      "--no-session",
      "--session-dir",
      join(temp.root, "agents", "demo", "sessions"),
      "--model",
      "anthropic/claude-sonnet-5",
      "--thinking",
      "medium",
      "--no-tools",
      "--no-approve",
    ]);
  });

  it("显式 sessionId 时使用 --session-id", async () => {
    const temp = await createTempRoot();
    const { runtime, logPath } = await runtimeForInvoke(temp);

    const result = await runtime.invoke(
      SPEC,
      invocation({ sessionId: "agent-demo-2" }),
    );

    expect(result.sessionId).toBe("agent-demo-2");
    const args = (await readFile(logPath, "utf8")).trim().split("\n");
    expect(args.slice(0, 3)).toEqual(["-p", "--session-id", "agent-demo-2"]);
    expect(args).not.toContain("--no-session");
  });

  it("非字符串任务先 JSON 序列化", async () => {
    const temp = await createTempRoot();
    const { runtime, stdinPath } = await runtimeForInvoke(temp);

    await runtime.invoke(SPEC, invocation({ input: { a: 1 } }));

    expect(await readFile(stdinPath, "utf8")).toBe('{"a":1}');
  });

  it("空任务不启动 pi", async () => {
    const temp = await createTempRoot();
    const { runtime, logPath } = await runtimeForInvoke(temp);

    await expect(
      runtime.invoke(SPEC, invocation({ input: "   \n" })),
    ).rejects.toMatchObject({ code: "EMPTY_TASK" });
    expect(await pathExists(logPath)).toBe(false);
  });

  it("退出码非零时返回 error 状态", async () => {
    const temp = await createTempRoot();
    const { runtime } = await runtimeForInvoke(temp, { FAKE_PI_EXIT: "3" });

    const result = await runtime.invoke(SPEC, invocation());

    expect(result.status).toBe("error");
    expect(result.exitCode).toBe(3);
    expect(result.stderr).toBe("ERR:text");
  });

  it("pi 不存在时返回未安装错误", async () => {
    const temp = await createTempRoot();
    await ensureRoot(temp.ctx);
    await ensureDirs(temp.ctx, "demo");
    const emptyBin = join(temp.root, "empty-bin");
    await mkdir(emptyBin);

    const runtime = new PiCliRuntime(temp.ctx, {
      env: { ...process.env, PATH: emptyBin },
    });

    await expect(
      runtime.invoke(SPEC, invocation()),
    ).rejects.toMatchObject({ code: "PI_NOT_FOUND" });
  });
});

describe("runCommand 打开会话", () => {
  it("同步配置后启动默认会话", async () => {
    const temp = await createTempRoot();
    await createAgent(temp.ctx, {
      id: "demo",
      model: "anthropic/claude-sonnet-5",
      prompt: "hello",
    });

    const logPath = join(temp.root, "pi.log");
    const bin = await writeFakePi(
      temp.root,
      `printf '%s\\n' "$@" > "$FAKE_PI_LOG"
exit 5`,
    );
    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(bin, { FAKE_PI_LOG: logPath }),
    });

    const exitCode = await runCommand(
      temp.ctx,
      {
        kind: "run",
        id: "demo",
        mode: "open",
        newSession: false,
        list: false,
        json: false,
        here: false,
      },
      { runtime },
    );

    expect(exitCode).toBe(5);
    const args = (await readFile(logPath, "utf8")).trim().split("\n");
    expect(args.slice(0, 2)).toEqual(["--session-id", "agent-demo"]);
    expect(
      await pathExists(
        join(temp.root, "agents", "demo", "workspace", ".pi", "settings.json"),
      ),
    ).toBe(true);
  });
});
