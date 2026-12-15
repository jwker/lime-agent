import {
  chmod,
  mkdir,
  readFile,
  readdir,
  realpath,
  writeFile,
} from "node:fs/promises";
import { delimiter, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runCommand } from "../src/cli/commands/run.js";
import type { ParsedCommand } from "../src/cli/args.js";
import { createAgent } from "../src/core/create.js";
import { logsDir, sessionsDir, workspaceDir } from "../src/core/paths.js";
import { sessionScopeDir } from "../src/core/sessions.js";
import { PiCliRuntime } from "../src/core/runtime/pi-cli.js";
import { createTempRoot, pathExists } from "./helpers.js";

type RunCommand = Extract<ParsedCommand, { kind: "run" }>;
type Temp = Awaited<ReturnType<typeof createTempRoot>>;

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

async function createDemo(
  ctx: Temp["ctx"],
  overrides: Partial<Parameters<typeof createAgent>[1]> = {},
) {
  await createAgent(ctx, {
    id: "demo",
    model: "anthropic/claude-sonnet-5",
    prompt: "AGENT",
    ...overrides,
  });
}

async function writeFakePi(root: string): Promise<string> {
  const bin = join(root, "bin");
  await mkdir(bin, { recursive: true });
  const path = join(bin, "pi");
  const script = `#!/bin/sh
{
  printf 'cwd=%s\\n' "$PWD"
  for arg in "$@"; do printf 'arg=%s\\n' "$arg"; done
} >> "$FAKE_PI_LOG"

session_dir=""
session_id=""
prev=""
for arg in "$@"; do
  if [ "$prev" = "--session-dir" ]; then session_dir="$arg"; fi
  if [ "$prev" = "--session-id" ]; then session_id="$arg"; fi
  prev="$arg"
done
if [ -n "$session_dir" ] && [ -n "$session_id" ]; then
  ts=$(date -u "+%Y-%m-%dT%H:%M:%S.000Z")
  printf '{"type":"session","id":"%s","timestamp":"%s","cwd":"%s"}\\n' "$session_id" "$ts" "$PWD" > "$session_dir/$session_id.jsonl"
fi
if [ "$1" = "-p" ]; then
  cat > "$FAKE_PI_STDIN"
  printf 'RESULT\\n'
fi
exit "\${FAKE_PI_EXIT:-0}"
`;
  await writeFile(path, script, "utf8");
  await chmod(path, 0o755);
  return bin;
}

function envFor(
  temp: Temp,
  bin: string,
  logPath: string,
  stdinPath: string,
): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: `${bin}${delimiter}/bin${delimiter}/usr/bin`,
    PI_CODING_AGENT_DIR: join(temp.root, "user-pi"),
    FAKE_PI_LOG: logPath,
    FAKE_PI_STDIN: stdinPath,
  };
}

async function readPiLog(path: string): Promise<{
  cwd: string;
  args: string[];
}> {
  const lines = (await readFile(path, "utf8")).trim().split("\n");
  return {
    cwd: lines[0]!.replace(/^cwd=/, ""),
    args: lines.slice(1).map((line) => line.replace(/^arg=/, "")),
  };
}

async function readRunStart(
  temp: Temp,
): Promise<Record<string, unknown>> {
  const dir = logsDir(temp.ctx, "demo");
  const entries = await readdir(dir);
  const jsonl = entries.find((name) => name.endsWith(".jsonl"));
  expect(jsonl).toBeDefined();
  const lines = (
    await readFile(join(dir, jsonl!), "utf8")
  )
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
  const start = lines.find((record) => record.event === "run_start");
  expect(start).toBeDefined();
  return start!;
}

function argValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index < 0) {
    return undefined;
  }
  return args[index + 1];
}

function argValues(args: string[], flag: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === flag && args[index + 1] !== undefined) {
      values.push(args[index + 1]!);
    }
  }
  return values;
}

async function snapshotDirectory(
  dir: string,
): Promise<Record<string, string>> {
  const snapshot: Record<string, string> = {};
  for (const entry of (await readdir(dir)).sort()) {
    snapshot[entry] = await readFile(join(dir, entry), "utf8");
  }
  return snapshot;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("项目目录运行集成场景", () => {
  it("--here 时假 pi 收到项目 cwd、项目提示词和 --approve，且不修改项目 .pi", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const project = join(temp.root, "project");
    await mkdir(join(project, ".pi"), { recursive: true });
    const canonicalProject = await realpath(project);
    const projectPi = join(canonicalProject, ".pi");
    await writeFile(join(projectPi, "SYSTEM.md"), "PROJECT SYSTEM\n", "utf8");
    await writeFile(
      join(projectPi, "APPEND_SYSTEM.md"),
      "PROJECT APPEND\n",
      "utf8",
    );
    await writeFile(join(projectPi, "notes.txt"), "keep\n", "utf8");
    const before = await snapshotDirectory(projectPi);

    const bin = await writeFakePi(temp.root);
    const logPath = join(temp.root, "pi.log");
    const stdinPath = join(temp.root, "pi.stdin");
    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(temp, bin, logPath, stdinPath),
    });
    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);

    const exitCode = await runCommand(
      temp.ctx,
      command({ task: "do it", here: true }),
      { runtime, launchDirectory: project },
    );

    expect(exitCode).toBe(0);
    expect(stdout).toHaveBeenCalledWith("RESULT\n");
    const pi = await readPiLog(logPath);
    expect(pi.cwd).toBe(canonicalProject);
    expect(pi.args[0]).toBe("-p");
    expect(pi.args).toContain("--no-session");
    expect(pi.args).toContain("--approve");
    expect(argValue(pi.args, "--model")).toBe("anthropic/claude-sonnet-5");
    expect(argValue(pi.args, "--thinking")).toBe("medium");
    expect(argValue(pi.args, "--tools")).toBe(
      "read,bash,edit,write,grep,find,ls",
    );
    const sessionDir = argValue(pi.args, "--session-dir");
    expect(sessionDir).toBe(
      sessionScopeDir(temp.ctx, "demo", canonicalProject),
    );
    expect(argValue(pi.args, "--system-prompt")).toBe(
      join(projectPi, "SYSTEM.md"),
    );
    expect(argValues(pi.args, "--append-system-prompt")).toEqual([
      join(projectPi, "APPEND_SYSTEM.md"),
      join(
        temp.root,
        "agents",
        "demo",
        "workspace",
        ".pi",
        "APPEND_SYSTEM.md",
      ),
    ]);
    expect(await readFile(stdinPath, "utf8")).toBe("do it");

    expect(await readRunStart(temp)).toMatchObject({
      cwd: canonicalProject,
      projectTrust: "approve",
    });
    expect(await snapshotDirectory(projectPi)).toEqual(before);
  });

  it("不带 --here 时使用 workspace、--no-approve，并忽略启动目录", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const project = join(temp.root, "project");
    await mkdir(project);
    const workspace = await realpath(workspaceDir(temp.ctx, "demo"));

    const bin = await writeFakePi(temp.root);
    const logPath = join(temp.root, "pi.log");
    const stdinPath = join(temp.root, "pi.stdin");
    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(temp, bin, logPath, stdinPath),
    });
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await runCommand(temp.ctx, command({ task: "hi" }), {
      runtime,
      launchDirectory: project,
    });

    const pi = await readPiLog(logPath);
    expect(pi.cwd).toBe(workspace);
    expect(pi.args).toContain("--no-approve");
    expect(pi.args).not.toContain("--approve");
    expect(argValue(pi.args, "--session-dir")).toBe(
      sessionsDir(temp.ctx, "demo"),
    );
    expect(await readRunStart(temp)).toMatchObject({
      cwd: workspace,
      projectTrust: "ignore",
    });
  });

  it("两个项目目录使用独立会话作用域，--list 与 --here --list 结果正确", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const projectA = join(temp.root, "project-a");
    const projectB = join(temp.root, "project-b");
    await mkdir(projectA);
    await mkdir(projectB);
    const canonicalA = await realpath(projectA);
    const canonicalB = await realpath(projectB);

    const bin = await writeFakePi(temp.root);
    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(
        temp,
        bin,
        join(temp.root, "pi.log"),
        join(temp.root, "pi.stdin"),
      ),
    });

    await runCommand(
      temp.ctx,
      command({
        mode: "open",
        here: true,
        sessionId: "agent-demo-a",
      }),
      { runtime, launchDirectory: projectA },
    );
    await runCommand(
      temp.ctx,
      command({
        mode: "open",
        here: true,
        sessionId: "agent-demo-b",
      }),
      { runtime, launchDirectory: projectB },
    );

    const dirA = sessionScopeDir(temp.ctx, "demo", canonicalA);
    const dirB = sessionScopeDir(temp.ctx, "demo", canonicalB);
    expect(dirA).not.toBe(dirB);
    expect(await pathExists(join(dirA, "agent-demo-a.jsonl"))).toBe(true);
    expect(await pathExists(join(dirB, "agent-demo-b.jsonl"))).toBe(true);
    expect(dirA.startsWith(join(sessionsDir(temp.ctx, "demo"), "scopes"))).toBe(
      true,
    );

    const stdout = vi
      .spyOn(process.stdout, "write")
      .mockImplementation(() => true);
    await runCommand(temp.ctx, command({ list: true, json: true }));
    const all = JSON.parse(
      stdout.mock.calls.map((call) => String(call[0])).join(""),
    ) as Array<{ id: string; cwd: string }>;
    expect(
      all
        .map((session) => ({ id: session.id, cwd: session.cwd }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([
      { id: "agent-demo-a", cwd: canonicalA },
      { id: "agent-demo-b", cwd: canonicalB },
    ]);

    stdout.mockClear();
    await runCommand(
      temp.ctx,
      command({ list: true, json: true, here: true }),
      { launchDirectory: projectA },
    );
    const here = JSON.parse(
      stdout.mock.calls.map((call) => String(call[0])).join(""),
    ) as Array<{ id: string; cwd: string }>;
    expect(here).toHaveLength(1);
    expect(here[0]).toMatchObject({
      id: "agent-demo-a",
      cwd: canonicalA,
    });

    stdout.mockClear();
    await runCommand(temp.ctx, command({ list: true }), {
      launchDirectory: projectA,
    });
    const table = stdout.mock.calls.map((call) => String(call[0])).join("");
    expect(table).toContain("CWD");
    expect(table).toContain(canonicalA);
    expect(table).toContain(canonicalB);
  });

  it("用户级提示词通过启动参数传给假 pi", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const project = join(temp.root, "project");
    await mkdir(project);
    const userPi = join(temp.root, "user-pi");
    await mkdir(userPi);
    await writeFile(join(userPi, "SYSTEM.md"), "USER SYSTEM\n", "utf8");
    await writeFile(join(userPi, "APPEND_SYSTEM.md"), "USER APPEND\n", "utf8");

    const bin = await writeFakePi(temp.root);
    const logPath = join(temp.root, "pi.log");
    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(temp, bin, logPath, join(temp.root, "pi.stdin")),
    });
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await runCommand(
      temp.ctx,
      command({ task: "hi", here: true }),
      { runtime, launchDirectory: project },
    );

    const pi = await readPiLog(logPath);
    expect(argValue(pi.args, "--system-prompt")).toBe(
      join(userPi, "SYSTEM.md"),
    );
    expect(argValues(pi.args, "--append-system-prompt")).toEqual([
      join(userPi, "APPEND_SYSTEM.md"),
      join(
        temp.root,
        "agents",
        "demo",
        "workspace",
        ".pi",
        "APPEND_SYSTEM.md",
      ),
    ]);
  });

  it("Agent 的 replace 提示词优先于项目 SYSTEM.md", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx, { promptMode: "replace" });
    const project = join(temp.root, "project");
    await mkdir(join(project, ".pi"), { recursive: true });
    const canonicalProject = await realpath(project);
    await writeFile(
      join(canonicalProject, ".pi", "SYSTEM.md"),
      "PROJECT\n",
      "utf8",
    );

    const bin = await writeFakePi(temp.root);
    const logPath = join(temp.root, "pi.log");
    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(
        temp,
        bin,
        logPath,
        join(temp.root, "pi.stdin"),
      ),
    });
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await runCommand(
      temp.ctx,
      command({ task: "hi", here: true }),
      { runtime, launchDirectory: project },
    );

    const pi = await readPiLog(logPath);
    expect(argValue(pi.args, "--system-prompt")).toBe(
      join(
        temp.root,
        "agents",
        "demo",
        "workspace",
        ".pi",
        "SYSTEM.md",
      ),
    );
    expect(argValue(pi.args, "--system-prompt")).not.toBe(
      join(canonicalProject, ".pi", "SYSTEM.md"),
    );
  });

  it("--here 指向 workspace 时有效信任为 ignore 并传 --no-approve", async () => {
    const temp = await createTempRoot();
    await createDemo(temp.ctx);
    const workspace = join(temp.root, "agents", "demo", "workspace");
    const canonicalWorkspace = await realpath(workspace);

    const bin = await writeFakePi(temp.root);
    const logPath = join(temp.root, "pi.log");
    const runtime = new PiCliRuntime(temp.ctx, {
      env: envFor(temp, bin, logPath, join(temp.root, "pi.stdin")),
    });
    vi.spyOn(process.stdout, "write").mockImplementation(() => true);

    await runCommand(
      temp.ctx,
      command({ task: "hi", here: true }),
      { runtime, launchDirectory: workspace },
    );

    const pi = await readPiLog(logPath);
    expect(pi.cwd).toBe(canonicalWorkspace);
    expect(pi.args.at(-1)).toBe("--no-approve");
    expect(pi.args).not.toContain("--approve");
    expect(argValue(pi.args, "--session-dir")).toBe(
      sessionsDir(temp.ctx, "demo"),
    );
    expect(await readRunStart(temp)).toMatchObject({
      cwd: canonicalWorkspace,
      projectTrust: "ignore",
    });
  });
});
